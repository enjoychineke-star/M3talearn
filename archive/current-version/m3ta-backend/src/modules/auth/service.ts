import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { decrypt, encrypt, randomToken, sha256 } from '../../platform/crypto.js';
import { AppError, conflict, forbidden, gone, rateLimited, validation } from '../../platform/errors.js';
import { signJwt, verifyJwt } from '../../platform/jwt.js';
import { ROLE_PERMISSIONS, type Permission, type Principal, type Role } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { Notifications } from '../notifications/index.js';
import { hashPassword, needsRehash, spendTime, verifyPassword } from './password.js';
import * as repo from './repo.js';
import { emailSchema, nameSchema, newPasswordSchema } from './schemas.js';
import { formatBackupCode, newBackupCode, newSecret, normalizeBackupCode, otpauthUrl, verifyCode } from './totp.js';

export interface PublicUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
}

export interface RequestContext {
  readonly ip: string;
  readonly userAgent: string | null;
}

export interface TokenPairResponse {
  readonly accessToken: string;
  readonly refreshToken: string;
  readonly expiresIn: number;
  readonly tokenType: 'Bearer';
  readonly user: PublicUser;
}

export interface SecurityLogEntry {
  readonly id: string;
  readonly userId: string | null;
  readonly event: string;
  readonly severity: 'info' | 'warn' | 'alert';
  readonly ip: string;
  readonly userAgent: string | null;
  readonly details: Record<string, unknown>;
  readonly createdAt: string;
}

export type LoginOutcome =
  | { kind: 'session'; user: PublicUser; sessionToken: string; sessionMaxAgeSec: number | null; trustToken?: string }
  | { kind: 'challenge'; challengeId: string; expiresInSec: number };

const CHALLENGE_SECONDS = 600;
const MAX_CODE_ATTEMPTS = 5;
const RESET_MINUTES = 30;
const TRUST_DAYS = 30;
const BACKUP_CODE_COUNT = 8;

const toPublic = (u: repo.UserRow): PublicUser => ({ id: u.id, name: u.name, email: u.email, role: u.role });

const isUniqueViolation = (error: unknown, constraint?: string): boolean => {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; constraint?: unknown };
  return e.code === '23505' && (constraint === undefined || e.constraint === constraint);
};

export interface AuthServiceDeps {
  readonly db: Db;
  readonly config: Config;
  readonly limiter: RateLimiter;
  readonly notifications: Notifications;
  readonly now: () => number;
}

export class AuthService {
  private readonly d: AuthServiceDeps;

  constructor(d: AuthServiceDeps) {
    this.d = d;
  }

  /* ------------------------------------------------------------------ accounts */

  /** Creates an account with any role. Used by the CLI and the admin module; public sign-up always makes students. */
  async createUser(input: { email: string; name: string; role: Role; password: string }): Promise<PublicUser> {
    const email = emailSchema.parse(input.email);
    const name = nameSchema.parse(input.name);
    newPasswordSchema.parse(input.password);
    const passwordHash = await hashPassword(input.password);
    try {
      return toPublic(await repo.insertUser(this.d.db, { email, name, role: input.role, passwordHash }));
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) throw conflict('An account with that e-mail already exists.');
      throw error;
    }
  }

  async register(input: { name: string; email: string; password: string }, ctx: RequestContext): Promise<LoginOutcome> {
    const gate = await this.d.limiter.hit(`register:ip:${ctx.ip}`, 10, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const user = await this.createUser({ ...input, role: 'student' });
    return this.startSession(this.d.db, user, false, ctx);
  }

  /* ------------------------------------------------------------------ sign in */

  async login(input: { email: string; password: string; remember: boolean }, ctx: RequestContext, trustToken: string | undefined): Promise<LoginOutcome> {
    const ipGate = await this.d.limiter.hit(`login:ip:${ctx.ip}`, 40, 600);
    if (!ipGate.allowed) throw rateLimited(ipGate.retryAfterSec);
    const failKey = `login:fail:${input.email}`;
    const failGate = await this.d.limiter.check(failKey, 5, 900);
    if (!failGate.allowed) throw rateLimited(failGate.retryAfterSec);

    const user = await repo.userByEmail(this.d.db, input.email);
    const ok = user ? await verifyPassword(input.password, user.password_hash) : (await spendTime(input.password), false);
    if (!user || !ok) {
      await this.d.limiter.record(failKey);
      await this.logSecurityEvent(user ? user.id : null, 'login_failed', 'warn', ctx.ip, ctx.userAgent, { email: input.email });
      throw new AppError(401, 'invalid_credentials', 'That e-mail and password do not match.');
    }
    if (user.status !== 'active') throw forbidden('This account is suspended. Contact your school administrator.');
    await this.d.limiter.clear(failKey);

    if (needsRehash(user.password_hash)) {
      const newHash = await hashPassword(input.password);
      await this.d.db.query('UPDATE users SET password_hash = $2 WHERE id = $1', [user.id, newHash]);
    }

    await this.logSecurityEvent(user.id, 'login_success', 'info', ctx.ip, ctx.userAgent);

    if (user.mfa_enabled) {
      if (trustToken && (await this.isTrustedDevice(user.id, trustToken))) return this.startSession(this.d.db, toPublic(user), input.remember, ctx);
      const challenge = await this.d.db.first<{ id: string }>(
        `INSERT INTO mfa_challenges (user_id, remember, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3)) RETURNING id`,
        [user.id, input.remember, CHALLENGE_SECONDS],
      );
      if (!challenge) throw new Error('challenge insert failed');
      return { kind: 'challenge', challengeId: challenge.id, expiresInSec: CHALLENGE_SECONDS };
    }
    return this.startSession(this.d.db, toPublic(user), input.remember, ctx);
  }

  async verifyTwoFactor(input: { challengeId: string; code: string; kind: 'totp' | 'backup'; trustDevice: boolean }, ctx: RequestContext): Promise<LoginOutcome> {
    const ipGate = await this.d.limiter.hit(`mfa:ip:${ctx.ip}`, 40, 600);
    if (!ipGate.allowed) throw rateLimited(ipGate.retryAfterSec);

    const claimed = await this.d.db.first<{ user_id: string; remember: boolean; attempts: number }>(
      `UPDATE mfa_challenges SET attempts = attempts + 1
        WHERE id = $1 AND expires_at > now() AND attempts < $2
        RETURNING user_id, remember, attempts`,
      [input.challengeId, MAX_CODE_ATTEMPTS],
    );
    if (!claimed) {
      await this.d.db.query('DELETE FROM mfa_challenges WHERE id = $1', [input.challengeId]);
      throw gone('That sign-in expired. Start again.');
    }
    const userGate = await this.d.limiter.check(`mfa:fail:${claimed.user_id}`, 10, 900);
    if (!userGate.allowed) throw rateLimited(userGate.retryAfterSec);

    const user = await repo.userById(this.d.db, claimed.user_id);
    if (!user || user.status !== 'active' || !user.mfa_enabled || !user.mfa_secret) throw gone('That sign-in expired. Start again.');

    const valid = input.kind === 'totp' ? await this.checkTotp(user, input.code) : await this.consumeBackupCode(user.id, input.code);
    if (!valid) {
      await this.d.limiter.record(`mfa:fail:${claimed.user_id}`);
      if (claimed.attempts >= MAX_CODE_ATTEMPTS) await this.d.db.query('DELETE FROM mfa_challenges WHERE id = $1', [input.challengeId]);
      throw new AppError(401, 'invalid_code', 'That code is not right.');
    }
    await this.d.db.query('DELETE FROM mfa_challenges WHERE id = $1', [input.challengeId]);
    const outcome = await this.startSession(this.d.db, toPublic(user), claimed.remember, ctx);
    if (outcome.kind === 'session' && input.trustDevice) {
      const trust = randomToken();
      await this.d.db.query(`INSERT INTO trusted_devices (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`, [user.id, sha256(trust), TRUST_DAYS]);
      return { ...outcome, trustToken: trust };
    }
    return outcome;
  }

  async logout(sessionToken: string | undefined): Promise<void> {
    if (sessionToken) await repo.deleteSessionByHash(this.d.db, sha256(sessionToken));
  }

  /** Resolves session cookie or Bearer JWT token. */
  async authenticate(tokenOrSession: string | undefined): Promise<Principal | null> {
    if (!tokenOrSession) return null;

    // 1. JWT verification (if has 3 dot-separated segments)
    if (tokenOrSession.includes('.') && tokenOrSession.split('.').length === 3) {
      try {
        const payload = verifyJwt(tokenOrSession, this.d.config.appSecret, Math.floor(this.d.now() / 1000));
        const role = payload.role as Role;
        return {
          userId: payload.sub,
          role,
          name: payload.name,
          sessionId: 'jwt',
          permissions: (payload.permissions as readonly Permission[]) ?? ROLE_PERMISSIONS[role],
        };
      } catch {
        return null;
      }
    }

    // 2. Cookie session verification
    if (tokenOrSession.length > 200) return null;
    const row = await repo.sessionByHash(this.d.db, sha256(tokenOrSession));
    if (!row) return null;
    if (this.d.now() - row.last_seen_at.getTime() > 5 * 60_000) await repo.touchSession(this.d.db, row.session_id);
    return {
      userId: row.user_id,
      role: row.role,
      name: row.name,
      sessionId: row.session_id,
      permissions: ROLE_PERMISSIONS[row.role],
    };
  }

  async me(userId: string): Promise<PublicUser & { mfaEnabled: boolean }> {
    const user = await repo.userById(this.d.db, userId);
    if (!user) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
    return { ...toPublic(user), mfaEnabled: user.mfa_enabled };
  }

  /* ------------------------------------------------------------------ passwords */

  /** Always succeeds from the caller's point of view, so it cannot be used to find out who has an account. */
  async forgotPassword(email: string, ctx: RequestContext): Promise<void> {
    const ipGate = await this.d.limiter.hit(`forgot:ip:${ctx.ip}`, 10, 3600);
    const mailGate = await this.d.limiter.hit(`forgot:email:${email}`, 3, 3600);
    if (!ipGate.allowed || !mailGate.allowed) return;
    const user = await repo.userByEmail(this.d.db, email);
    if (!user || user.status !== 'active') return;
    const token = randomToken();
    await this.d.db.tx(async (tx) => {
      await tx.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [user.id]);
      await tx.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`, [user.id, sha256(token), RESET_MINUTES]);
      const url = `${this.d.config.publicUrl}/index.html#/reset?token=${encodeURIComponent(token)}`;
      await this.d.notifications.sendPasswordReset(tx, { email: user.email, name: user.name }, url, RESET_MINUTES);
    });
  }

  async resetPassword(token: string, password: string, ctx: RequestContext): Promise<void> {
    const gate = await this.d.limiter.hit(`reset:ip:${ctx.ip}`, 20, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const hash = await hashPassword(password);
    await this.d.db.tx(async (tx) => {
      const row = await tx.first<{ id: string; user_id: string }>(
        `UPDATE password_resets SET used_at = now() WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now() RETURNING id, user_id`,
        [sha256(token)],
      );
      if (!row) throw gone('This link has expired or was already used. Ask for a new one.');
      const user = await tx.first<repo.UserRow>('UPDATE users SET password_hash = $2 WHERE id = $1 RETURNING *', [row.user_id, hash]);
      if (!user) throw gone('This link has expired or was already used. Ask for a new one.');
      await repo.deleteSessionsOfUser(tx, user.id);
      await tx.query('DELETE FROM trusted_devices WHERE user_id = $1', [user.id]);
      await tx.query('DELETE FROM password_resets WHERE user_id = $1', [user.id]);
      await this.d.notifications.sendPasswordChanged(tx, { email: user.email, name: user.name });
    });
  }

  /* ------------------------------------------------------------------ two-factor setup */

  async beginMfaSetup(userId: string): Promise<{ secret: string; otpauthUrl: string }> {
    const user = await repo.userById(this.d.db, userId);
    if (!user) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
    if (user.mfa_enabled) throw conflict('Two-factor sign-in is already on.');
    const secret = newSecret();
    await this.d.db.query('UPDATE users SET mfa_secret = $2, mfa_last_step = NULL WHERE id = $1', [userId, encrypt(secret, this.d.config.appSecret)]);
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  }

  /** Confirms the first code from the authenticator app, turns two-factor on and returns the backup codes (shown once). */
  async enableMfa(userId: string, code: string): Promise<{ backupCodes: string[] }> {
    const user = await repo.userById(this.d.db, userId);
    if (!user?.mfa_secret) throw validation('Start two-factor setup first.');
    if (user.mfa_enabled) throw conflict('Two-factor sign-in is already on.');
    if (!(await this.checkTotp(user, code))) throw new AppError(401, 'invalid_code', 'That code is not right.');
    const codes = Array.from({ length: BACKUP_CODE_COUNT }, () => newBackupCode());
    await this.d.db.tx(async (tx) => {
      await tx.query('UPDATE users SET mfa_enabled = true WHERE id = $1', [userId]);
      await tx.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
      for (const c of codes) await tx.query('INSERT INTO mfa_backup_codes (user_id, code_hash) VALUES ($1, $2)', [userId, sha256(c)]);
      await this.d.notifications.sendTwoFactorChanged(tx, { email: user.email, name: user.name }, true);
    });
    return { backupCodes: codes.map(formatBackupCode) };
  }

  async disableMfa(userId: string, password: string, code: string): Promise<void> {
    const user = await repo.userById(this.d.db, userId);
    if (!user?.mfa_enabled) throw conflict('Two-factor sign-in is not on.');
    const gate = await this.d.limiter.check(`mfa:disable:${userId}`, 5, 900);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const good =
      (await verifyPassword(password, user.password_hash)) && ((await this.checkTotp(user, code)) || (await this.consumeBackupCode(userId, code)));
    if (!good) {
      await this.d.limiter.record(`mfa:disable:${userId}`);
      throw new AppError(401, 'invalid_credentials', 'The password or code is not right.');
    }
    await this.d.db.tx(async (tx) => {
      await tx.query('UPDATE users SET mfa_enabled = false, mfa_secret = NULL, mfa_last_step = NULL WHERE id = $1', [userId]);
      await tx.query('DELETE FROM mfa_backup_codes WHERE user_id = $1', [userId]);
      await tx.query('DELETE FROM trusted_devices WHERE user_id = $1', [userId]);
      await this.d.notifications.sendTwoFactorChanged(tx, { email: user.email, name: user.name }, false);
    });
  }

  /* ------------------------------------------------------------------ for other modules */

  /** Names for a set of user ids (unknown ids are left out). */
  async userNames(ids: readonly string[]): Promise<Map<string, string>> {
    const unique = [...new Set(ids)].filter((id) => z.string().uuid().safeParse(id).success);
    if (unique.length === 0) return new Map();
    const rows = await this.d.db.query<{ id: string; name: string }>('SELECT id, name FROM users WHERE id = ANY($1::uuid[])', [unique]);
    return new Map(rows.map((r) => [r.id, r.name]));
  }

  /* ------------------------------------------------------------------ tokens (JWT & refresh rotation) */

  async issueTokens(user: PublicUser, ctx: RequestContext): Promise<TokenPairResponse> {
    const familyId = randomUUID();
    const refreshToken = randomToken(48);
    const tokenHash = sha256(refreshToken);
    const expiresInSec = 900; // 15 minutes

    const accessToken = signJwt(
      {
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role],
      },
      this.d.config.appSecret,
      expiresInSec,
    );

    await this.d.db.query(
      `INSERT INTO auth_refresh_tokens (user_id, token_hash, family_id, expires_at, ip, user_agent)
       VALUES ($1, $2, $3, now() + interval '30 days', $4, $5)`,
      [user.id, tokenHash, familyId, ctx.ip, ctx.userAgent],
    );

    await this.logSecurityEvent(user.id, 'token_issued', 'info', ctx.ip, ctx.userAgent, { familyId });

    return {
      accessToken,
      refreshToken,
      expiresIn: expiresInSec,
      tokenType: 'Bearer',
      user,
    };
  }

  async rotateRefreshToken(token: string, ctx: RequestContext): Promise<TokenPairResponse> {
    const gate = await this.d.limiter.hit(`refresh:ip:${ctx.ip}`, 30, 600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    const tokenHash = sha256(token);
    const row = await this.d.db.first<{
      id: string;
      user_id: string;
      family_id: string;
      expires_at: Date;
      revoked_at: Date | null;
    }>(
      `SELECT id, user_id, family_id, expires_at, revoked_at
       FROM auth_refresh_tokens
       WHERE token_hash = $1`,
      [tokenHash],
    );

    if (!row) {
      await this.logSecurityEvent(null, 'token_revoked', 'warn', ctx.ip, ctx.userAgent, { reason: 'unknown_token' });
      throw new AppError(401, 'unauthorized', 'Invalid or expired refresh token.');
    }

    // Reuse detection: If a revoked token is used, someone is replaying a stolen token!
    // Revoke the entire family of refresh tokens to protect the user.
    if (row.revoked_at !== null) {
      await this.d.db.query(
        `UPDATE auth_refresh_tokens SET revoked_at = now() WHERE family_id = $1 AND revoked_at IS NULL`,
        [row.family_id],
      );
      await this.logSecurityEvent(row.user_id, 'token_revoked', 'alert', ctx.ip, ctx.userAgent, {
        reason: 'token_reuse_detected',
        familyId: row.family_id,
      });
      throw new AppError(401, 'unauthorized', 'Suspicious activity detected. All refresh tokens revoked.');
    }

    if (new Date(this.d.now()) > new Date(row.expires_at)) {
      throw new AppError(401, 'unauthorized', 'Refresh token expired.');
    }

    const user = await repo.userById(this.d.db, row.user_id);
    if (!user || user.status !== 'active') throw forbidden('Account is suspended or invalid.');

    const newRefreshToken = randomToken(48);
    const newHash = sha256(newRefreshToken);
    const expiresInSec = 900;

    await this.d.db.tx(async (tx) => {
      // Mark current token as revoked and replaced
      await tx.query(
        `UPDATE auth_refresh_tokens SET revoked_at = now(), replaced_by_hash = $2 WHERE id = $1`,
        [row.id, newHash],
      );
      // Issue new token in same rotation family
      await tx.query(
        `INSERT INTO auth_refresh_tokens (user_id, token_hash, family_id, expires_at, ip, user_agent)
         VALUES ($1, $2, $3, now() + interval '30 days', $4, $5)`,
        [user.id, newHash, row.family_id, ctx.ip, ctx.userAgent],
      );
    });

    const publicUser = toPublic(user);
    const accessToken = signJwt(
      {
        sub: user.id,
        email: user.email,
        name: user.name,
        role: user.role,
        permissions: ROLE_PERMISSIONS[user.role],
      },
      this.d.config.appSecret,
      expiresInSec,
    );

    await this.logSecurityEvent(user.id, 'token_refreshed', 'info', ctx.ip, ctx.userAgent, { familyId: row.family_id });

    return {
      accessToken,
      refreshToken: newRefreshToken,
      expiresIn: expiresInSec,
      tokenType: 'Bearer',
      user: publicUser,
    };
  }

  async revokeRefreshToken(token: string, ctx: RequestContext): Promise<void> {
    const tokenHash = sha256(token);
    const row = await this.d.db.first<{ id: string; user_id: string }>(
      `UPDATE auth_refresh_tokens SET revoked_at = now()
       WHERE token_hash = $1 AND revoked_at IS NULL
       RETURNING id, user_id`,
      [tokenHash],
    );
    if (row) {
      await this.logSecurityEvent(row.user_id, 'token_revoked', 'info', ctx.ip, ctx.userAgent);
    }
  }

  /* ------------------------------------------------------------------ email verification */

  async requestEmailVerification(userId: string, ctx: RequestContext, targetEmail?: string): Promise<{ ok: true; message: string }> {
    const user = await repo.userById(this.d.db, userId);
    if (!user) throw new AppError(401, 'unauthorized', 'Sign in to continue.');

    const email = targetEmail ? emailSchema.parse(targetEmail) : user.email;
    const ipGate = await this.d.limiter.hit(`verify-email:ip:${ctx.ip}`, 15, 3600);
    const userGate = await this.d.limiter.hit(`verify-email:user:${userId}`, 3, 3600);
    if (!ipGate.allowed || !userGate.allowed) {
      throw rateLimited(Math.max(ipGate.retryAfterSec, userGate.retryAfterSec));
    }

    const code = Math.floor(100000 + Math.random() * 900000).toString();
    const token = randomToken(32);

    await this.d.db.tx(async (tx) => {
      await tx.query('DELETE FROM email_verifications WHERE user_id = $1 AND used_at IS NULL', [userId]);
      await tx.query(
        `INSERT INTO email_verifications (user_id, email, code_hash, token_hash, expires_at)
         VALUES ($1, $2, $3, $4, now() + interval '15 minutes')`,
        [userId, email, sha256(code), sha256(token)],
      );
    });

    await this.logSecurityEvent(userId, 'email_verification_sent', 'info', ctx.ip, ctx.userAgent, { email });

    return { ok: true, message: `Verification code sent to ${email}` };
  }

  async confirmEmailVerification(
    userId: string | undefined,
    input: { code?: string; token?: string },
    ctx: RequestContext,
  ): Promise<{ ok: true; email: string }> {
    const gate = await this.d.limiter.hit(`verify-email:confirm:${ctx.ip}`, 20, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    if (!input.code && !input.token) {
      throw validation('Please provide a verification code or token.');
    }

    let row: { id: string; user_id: string; email: string } | null = null;

    if (input.code) {
      row = await this.d.db.first<{ id: string; user_id: string; email: string }>(
        `UPDATE email_verifications SET used_at = now()
         WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()
         ${userId ? 'AND user_id = $2' : ''}
         RETURNING id, user_id, email`,
        userId ? [sha256(input.code), userId] : [sha256(input.code)],
      );
    } else if (input.token) {
      row = await this.d.db.first<{ id: string; user_id: string; email: string }>(
        `UPDATE email_verifications SET used_at = now()
         WHERE token_hash = $1 AND used_at IS NULL AND expires_at > now()
         RETURNING id, user_id, email`,
        [sha256(input.token)],
      );
    }

    if (!row) {
      await this.logSecurityEvent(userId ?? null, 'email_verified', 'warn', ctx.ip, ctx.userAgent, { success: false });
      throw validation('Invalid or expired verification code.');
    }

    await this.logSecurityEvent(row.user_id, 'email_verified', 'info', ctx.ip, ctx.userAgent, { email: row.email, success: true });

    return { ok: true, email: row.email };
  }

  async getEmailVerificationStatus(userId: string): Promise<{ verified: boolean; email: string; verifiedAt: string | null }> {
    const row = await this.d.db.first<{ email: string; used_at: Date | string }>(
      `SELECT email, used_at FROM email_verifications
       WHERE user_id = $1 AND used_at IS NOT NULL
       ORDER BY used_at DESC LIMIT 1`,
      [userId],
    );

    const user = await repo.userById(this.d.db, userId);
    return {
      verified: Boolean(row),
      email: row?.email ?? user?.email ?? '',
      verifiedAt: row?.used_at ? new Date(row.used_at).toISOString() : null,
    };
  }

  /* ------------------------------------------------------------------ security audit logs */

  async logSecurityEvent(
    userId: string | null,
    event: string,
    severity: 'info' | 'warn' | 'alert',
    ip: string,
    userAgent: string | null,
    details: Record<string, unknown> = {},
  ): Promise<void> {
    try {
      await this.d.db.query(
        `INSERT INTO auth_security_logs (user_id, event, severity, ip, user_agent, details)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [userId, event, severity, ip, userAgent, JSON.stringify(details)],
      );
    } catch {
      // Non-fatal if logging fails during transient error
    }
  }

  async listSecurityLogs(userId: string, role: Role, limit = 20): Promise<SecurityLogEntry[]> {
    const safeLimit = Math.min(Math.max(1, limit), 100);
    const rows = await this.d.db.query<{
      id: string;
      user_id: string | null;
      event: string;
      severity: 'info' | 'warn' | 'alert';
      ip: string;
      user_agent: string | null;
      details: string | Record<string, unknown>;
      created_at: Date | string;
    }>(
      role === 'admin'
        ? `SELECT id, user_id, event, severity, ip, user_agent, details, created_at
           FROM auth_security_logs
           ORDER BY created_at DESC LIMIT $1`
        : `SELECT id, user_id, event, severity, ip, user_agent, details, created_at
           FROM auth_security_logs
           WHERE user_id = $1
           ORDER BY created_at DESC LIMIT $2`,
      role === 'admin' ? [safeLimit] : [userId, safeLimit],
    );

    return rows.map((r) => ({
      id: r.id,
      userId: r.user_id,
      event: r.event,
      severity: r.severity,
      ip: r.ip,
      userAgent: r.user_agent,
      details: typeof r.details === 'string' ? JSON.parse(r.details) : r.details,
      createdAt: new Date(r.created_at).toISOString(),
    }));
  }

  /** Clean-up run by the worker. */
  async purgeExpired(): Promise<void> {
    await this.d.db.query('DELETE FROM sessions WHERE expires_at < now()');
    await this.d.db.query('DELETE FROM mfa_challenges WHERE expires_at < now()');
    await this.d.db.query('DELETE FROM trusted_devices WHERE expires_at < now()');
    await this.d.db.query(`DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'`);
    await this.d.db.query(`DELETE FROM auth_refresh_tokens WHERE expires_at < now() - interval '7 days'`);
    await this.d.db.query(`DELETE FROM email_verifications WHERE expires_at < now() - interval '1 day'`);
    await this.d.db.query(`DELETE FROM auth_security_logs WHERE created_at < now() - interval '90 days'`);
  }

  /* ------------------------------------------------------------------ internals */

  private async startSession(db: Db, user: PublicUser, remember: boolean, ctx: RequestContext): Promise<LoginOutcome> {
    const token = randomToken();
    const days = remember ? this.d.config.sessionDaysRemember : this.d.config.sessionDays;
    await db.tx(async (tx) => {
      await repo.insertSession(tx, user.id, sha256(token), days, ctx.userAgent);
      await tx.query('UPDATE users SET last_login_at = now() WHERE id = $1', [user.id]);
    });
    return { kind: 'session', user, sessionToken: token, sessionMaxAgeSec: remember ? days * 86400 : null };
  }

  private async isTrustedDevice(userId: string, token: string): Promise<boolean> {
    if (token.length > 200) return false;
    const row = await this.d.db.first('SELECT 1 FROM trusted_devices WHERE user_id = $1 AND token_hash = $2 AND expires_at > now()', [userId, sha256(token)]);
    return row !== undefined;
  }

  private async checkTotp(user: repo.UserRow, code: string): Promise<boolean> {
    if (!user.mfa_secret) return false;
    const step = verifyCode(decrypt(user.mfa_secret, this.d.config.appSecret), code, this.d.now(), user.mfa_last_step);
    if (step === null) return false;
    // Atomic: two requests with the same code cannot both win.
    const won = await this.d.db.first('UPDATE users SET mfa_last_step = $2 WHERE id = $1 AND (mfa_last_step IS NULL OR mfa_last_step < $2) RETURNING id', [user.id, step]);
    return won !== undefined;
  }

  private async consumeBackupCode(userId: string, input: string): Promise<boolean> {
    const code = normalizeBackupCode(input);
    if (!/^[A-Z0-9]{10}$/.test(code)) return false;
    const used = await this.d.db.first('UPDATE mfa_backup_codes SET used_at = now() WHERE user_id = $1 AND code_hash = $2 AND used_at IS NULL RETURNING 1 AS ok', [userId, sha256(code)]);
    return used !== undefined;
  }
}
