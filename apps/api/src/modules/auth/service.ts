import { z } from 'zod';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { isUniqueViolation } from '../../platform/db.js';
import { randomInt } from 'node:crypto';
import { decrypt, encrypt, randomToken, sha256 } from '../../platform/crypto.js';
import { AppError, conflict, forbidden, gone, rateLimited, validation } from '../../platform/errors.js';
import type { Level } from '../../platform/levels.js';
import type { Principal, Role } from '../../platform/principal.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { Notifications } from '../notifications/index.js';
import { describeDevice } from './device.js';
import { hashPassword, spendTime, verifyPassword } from './password.js';
import * as repo from './repo.js';
import { emailSchema, nameSchema, newPasswordSchema } from './schemas.js';
import { formatBackupCode, newBackupCode, newSecret, normalizeBackupCode, otpauthUrl, verifyCode } from './totp.js';

export interface PublicUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
  readonly role: Role;
  /** The class a student is in. Null for everyone else, and until a student chooses. */
  readonly level: Level | null;
}

export interface RequestContext {
  readonly ip: string;
  readonly userAgent: string | null;
}

export type LoginOutcome =
  | { kind: 'session'; user: PublicUser; sessionToken: string; sessionMaxAgeSec: number | null; trustToken?: string }
  | { kind: 'challenge'; challengeId: string; expiresInSec: number };

const CHALLENGE_SECONDS = 600;
const MAX_CODE_ATTEMPTS = 5;
const RESET_MINUTES = 30;
const INVITE_DAYS = 7;
const EMAIL_CODE_MINUTES = 30;
const TRUST_DAYS = 30;
const BACKUP_CODE_COUNT = 8;

const toPublic = (u: repo.UserRow): PublicUser => ({ id: u.id, name: u.name, email: u.email, role: u.role, level: u.level });

export interface AuthServiceDeps {
  readonly db: Db;
  readonly config: Config;
  readonly limiter: RateLimiter;
  readonly notifications: Notifications;
  readonly now: () => number;
}

export class AuthService {
  constructor(private readonly d: AuthServiceDeps) {}

  /* ------------------------------------------------------------------ accounts */

  /** Creates an account with any role. Used by the CLI and the admin module; public sign-up always makes students. */
  async createUser(input: { email: string; name: string; role: Role; password: string; level?: Level | null }): Promise<PublicUser> {
    const email = emailSchema.parse(input.email);
    const name = nameSchema.parse(input.name);
    newPasswordSchema.parse(input.password);
    const passwordHash = await hashPassword(input.password);
    try {
      // Whoever makes an account for someone else vouches for the address.
      return toPublic(await repo.insertUser(this.d.db, { email, name, role: input.role, level: input.role === 'student' ? (input.level ?? null) : null, passwordHash, verified: true }));
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) throw conflict('An account with that e-mail already exists.');
      throw error;
    }
  }

  /** Makes a teacher account nobody knows the password of, and e-mails a link to choose one. */
  async inviteTeacher(input: { email: string; name: string }): Promise<PublicUser> {
    const email = emailSchema.parse(input.email);
    const name = nameSchema.parse(input.name);
    const passwordHash = await hashPassword(randomToken());
    try {
      return await this.d.db.tx(async (tx) => {
        const user = await repo.insertUser(tx, { email, name, role: 'teacher', level: null, passwordHash, verified: true });
        const link = await this.passwordLink(tx, user.id, INVITE_DAYS * 24 * 60);
        await this.d.notifications.sendInvitation(tx, { email, name }, `${link}&new=1`, INVITE_DAYS);
        return toPublic(user);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) throw conflict('An account with that e-mail already exists.');
      throw error;
    }
  }

  /** A one-time link to choose a password. Any earlier unused link stops working. */
  private async passwordLink(tx: Db, userId: string, minutes: number): Promise<string> {
    const token = randomToken();
    await tx.query('DELETE FROM password_resets WHERE user_id = $1 AND used_at IS NULL', [userId]);
    await tx.query(`INSERT INTO password_resets (user_id, token_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))`, [userId, sha256(token), minutes]);
    return `${this.d.config.publicUrl}/reset#token=${encodeURIComponent(token)}`;
  }

  async register(input: { name: string; email: string; password: string; level?: Level | undefined }, ctx: RequestContext): Promise<LoginOutcome> {
    const gate = await this.d.limiter.hit(`register:ip:${ctx.ip}`, 10, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const passwordHash = await hashPassword(input.password);
    try {
      return await this.d.db.tx(async (tx) => {
        const user = await repo.insertUser(tx, { email: input.email, name: input.name, role: 'student', level: input.level ?? null, passwordHash, verified: false });
        await this.sendEmailCode(tx, user);
        return this.startSession(tx, toPublic(user), false, ctx);
      });
    } catch (error) {
      if (isUniqueViolation(error, 'users_email_key')) throw conflict('An account with that e-mail already exists.');
      throw error;
    }
  }

  /* ------------------------------------------------------------------ e-mail address */

  /** Without a mail server nobody could receive a code, so then it is asked for but not insisted on. */
  get emailRequired(): boolean {
    return this.d.config.smtpUrl !== undefined;
  }

  /** Keyed with the app's secret, because six digits alone are quickly guessed from a leaked hash. */
  private emailCodeHash(userId: string, code: string): Buffer {
    return sha256(`${this.d.config.appSecret}:email:${userId}:${code}`);
  }

  private async sendEmailCode(tx: Db, user: { id: string; email: string; name: string }): Promise<void> {
    const code = String(randomInt(1_000_000)).padStart(6, '0');
    await tx.query(
      `INSERT INTO email_codes (user_id, code_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3))
       ON CONFLICT (user_id) DO UPDATE SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = now()`,
      [user.id, this.emailCodeHash(user.id, code), EMAIL_CODE_MINUTES],
    );
    await this.d.notifications.sendEmailCode(tx, { email: user.email, name: user.name }, code, EMAIL_CODE_MINUTES);
  }

  /** A new code replaces the last one. */
  async resendEmailCode(userId: string): Promise<void> {
    const user = await repo.userById(this.d.db, userId);
    if (!user || user.email_verified_at) return;
    for (const [key, limit, seconds] of [[`email:resend:${userId}`, 1, 45], [`email:resend-hour:${userId}`, 6, 3600]] as const) {
      const gate = await this.d.limiter.hit(key, limit, seconds);
      if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    }
    await this.d.db.tx((tx) => this.sendEmailCode(tx, user));
  }

  async verifyEmail(userId: string, code: string): Promise<void> {
    // Across all codes: asking for new ones does not buy more guesses.
    const gate = await this.d.limiter.hit(`email:verify:${userId}`, 20, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const tried = await this.d.db.first<{ code_hash: Buffer }>(
      'UPDATE email_codes SET attempts = attempts + 1 WHERE user_id = $1 AND expires_at > now() AND attempts < $2 RETURNING code_hash',
      [userId, MAX_CODE_ATTEMPTS],
    );
    if (!tried) {
      if ((await repo.userById(this.d.db, userId))?.email_verified_at) return;
      throw gone('That code has expired. Ask for a new one.');
    }
    if (!tried.code_hash.equals(this.emailCodeHash(userId, code))) throw new AppError(422, 'invalid_code', 'That code is not right. Check the latest e-mail.');
    await this.d.db.tx(async (tx) => {
      // Only the request that really confirms the address gets a row back, so the welcome goes out once.
      const user = await tx.first<repo.UserRow>('UPDATE users SET email_verified_at = now() WHERE id = $1 AND email_verified_at IS NULL RETURNING *', [userId]);
      if (user) await this.d.notifications.sendWelcome(tx, { email: user.email, name: user.name }, `${this.d.config.publicUrl}/dashboard`);
      await tx.query('DELETE FROM email_codes WHERE user_id = $1', [userId]);
    });
  }

  /* ------------------------------------------------------------------ sign in */

  /** A finished sign-in: starts the session and tells the owner by e-mail. */
  private async signIn(user: repo.UserRow, remember: boolean, ctx: RequestContext): Promise<LoginOutcome> {
    return this.d.db.tx(async (tx) => {
      const outcome = await this.startSession(tx, toPublic(user), remember, ctx);
      // An unconfirmed address may belong to a stranger, who should not get mail about someone else's sign-ins.
      if (user.email_verified_at) {
        await this.d.notifications.sendSignedIn(tx, { email: user.email, name: user.name }, { at: new Date(this.d.now()), device: describeDevice(ctx.userAgent), resetLink: `${this.d.config.publicUrl}/forgot` });
      }
      return outcome;
    });
  }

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
      throw new AppError(401, 'invalid_credentials', 'That e-mail and password do not match.');
    }
    if (user.status !== 'active') throw forbidden('This account is suspended. Contact your school administrator.');
    await this.d.limiter.clear(failKey);

    if (user.mfa_enabled) {
      if (trustToken && (await this.isTrustedDevice(user.id, trustToken))) return this.signIn(user, input.remember, ctx);
      const challenge = await this.d.db.first<{ id: string }>(
        `INSERT INTO mfa_challenges (user_id, remember, expires_at) VALUES ($1, $2, now() + make_interval(secs => $3)) RETURNING id`,
        [user.id, input.remember, CHALLENGE_SECONDS],
      );
      if (!challenge) throw new Error('challenge insert failed');
      return { kind: 'challenge', challengeId: challenge.id, expiresInSec: CHALLENGE_SECONDS };
    }
    return this.signIn(user, input.remember, ctx);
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
    const outcome = await this.signIn(user, claimed.remember, ctx);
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

  /** Resolves the session cookie. Null for anything unknown, expired, or belonging to a suspended account. */
  async authenticate(sessionToken: string | undefined): Promise<Principal | null> {
    if (!sessionToken || sessionToken.length > 200) return null;
    const row = await repo.sessionByHash(this.d.db, sha256(sessionToken));
    if (!row) return null;
    if (this.d.now() - row.last_seen_at.getTime() > 5 * 60_000) await repo.touchSession(this.d.db, row.session_id);
    return { userId: row.user_id, role: row.role, name: row.name, sessionId: row.session_id, level: row.level, emailVerified: row.email_verified };
  }

  async me(userId: string): Promise<PublicUser & { mfaEnabled: boolean; emailVerified: boolean; emailRequired: boolean }> {
    const user = await repo.userById(this.d.db, userId);
    if (!user) throw new AppError(401, 'unauthorized', 'Sign in to continue.');
    return { ...toPublic(user), mfaEnabled: user.mfa_enabled, emailVerified: user.email_verified_at !== null, emailRequired: this.emailRequired };
  }

  /** A student moves to another class (a new school year, or the wrong one picked at sign-up). */
  async setLevel(userId: string, level: Level): Promise<void> {
    await this.d.db.query(`UPDATE users SET level = $2 WHERE id = $1 AND role = 'student'`, [userId, level]);
  }

  /* ------------------------------------------------------------------ passwords */

  /** Always succeeds from the caller's point of view, so it cannot be used to find out who has an account. */
  async forgotPassword(email: string, ctx: RequestContext): Promise<void> {
    const ipGate = await this.d.limiter.hit(`forgot:ip:${ctx.ip}`, 10, 3600);
    const mailGate = await this.d.limiter.hit(`forgot:email:${email}`, 3, 3600);
    if (!ipGate.allowed || !mailGate.allowed) return;
    const user = await repo.userByEmail(this.d.db, email);
    if (!user || user.status !== 'active') return;
    await this.d.db.tx(async (tx) => {
      const url = await this.passwordLink(tx, user.id, RESET_MINUTES);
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
      const user = await tx.first<repo.UserRow>('UPDATE users SET password_hash = $2, email_verified_at = coalesce(email_verified_at, now()) WHERE id = $1 RETURNING *', [row.user_id, hash]);
      // The link arrived in their inbox, which is what verifying an address proves.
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

  /** Clean-up run by the worker. */
  async purgeExpired(): Promise<void> {
    await this.d.db.query('DELETE FROM sessions WHERE expires_at < now()');
    await this.d.db.query('DELETE FROM mfa_challenges WHERE expires_at < now()');
    await this.d.db.query(`DELETE FROM email_codes WHERE expires_at < now() - interval '1 day'`);
    await this.d.db.query('DELETE FROM trusted_devices WHERE expires_at < now()');
    await this.d.db.query(`DELETE FROM password_resets WHERE expires_at < now() - interval '1 day'`);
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
