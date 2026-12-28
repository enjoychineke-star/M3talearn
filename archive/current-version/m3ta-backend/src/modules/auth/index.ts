import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { forbidden, unauthorized } from '../../platform/errors.js';
import type { Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { hasPermission, type Permission, type Principal, type Role } from '../../platform/principal.js';
import type { Notifications } from '../notifications/index.js';
import { counts, directory, setStatus, type AccountCounts, type AccountState, type DirectoryEntry, type DirectoryQuery, type DirectoryRole } from './directory.js';
import * as repo from './repo.js';
import { registerAuthRoutes } from './routes.js';
import { AuthService, type PublicUser, type RequestContext, type SecurityLogEntry, type TokenPairResponse } from './service.js';

export type { PublicUser, SecurityLogEntry, TokenPairResponse } from './service.js';
export type { AccountCounts, AccountState, DirectoryEntry, DirectoryQuery, DirectoryRole, DirectorySort } from './directory.js';
export { hasPermission, type Permission, type Role } from '../../platform/principal.js';

/**
 * Auth module: accounts, sessions, two-factor, password reset, and the "who is this request?" check that every
 * other module relies on. It owns the users/sessions/mfa tables; everything else asks through this interface.
 */
export interface AuthApi {
  /** Display names for user ids. Unknown ids are left out of the map. */
  userNames(ids: readonly string[]): Promise<Map<string, string>>;
  /** Creates an account with any role (CLI, and later the admin module). Sign-up on the web only makes students. */
  createUser(input: { email: string; name: string; role: Role; password: string }): Promise<PublicUser>;
  /** Looks an account up by e-mail (operator tools only). */
  findByEmail(email: string): Promise<PublicUser | null>;
  /** Teachers or students, filtered, sorted and paged. No e-mail addresses are ever returned. */
  directory(query: DirectoryQuery): Promise<{ rows: DirectoryEntry[]; total: number }>;
  /** Head-counts for the admin overview. `activeSince` counts active accounts seen at or after `since`. */
  counts(role: DirectoryRole, since: Date): Promise<AccountCounts>;
  /** Suspends or re-activates a teacher or student (null when there is no such one). Suspending ends their sessions at once. */
  setStatus(id: string, role: DirectoryRole, status: AccountState): Promise<{ id: string; name: string; status: AccountState } | null>;
  /** Issues an access token (JWT) and rotating refresh token for a user. */
  issueTokenPair(user: PublicUser, ctx: RequestContext): Promise<TokenPairResponse>;
  /** Rotates a refresh token, validating reuse protection and expiration. */
  rotateRefreshToken(refreshToken: string, ctx: RequestContext): Promise<TokenPairResponse>;
  /** Revokes a refresh token. */
  revokeRefreshToken(refreshToken: string, ctx: RequestContext): Promise<void>;
  /** Verifies a JWT access token or session token and returns the principal. */
  verifyAccessToken(token: string): Promise<Principal | null>;
  /** Route guard requiring a specific fine-grained RBAC permission. */
  requirePermission(permission: Permission): (request: FastifyRequest) => Promise<void>;
  /** Logs a security event to auth_security_logs. */
  logSecurityEvent(
    userId: string | null,
    event: string,
    severity: 'info' | 'warn' | 'alert',
    ip: string,
    userAgent: string | null,
    details?: Record<string, unknown>,
  ): Promise<void>;
}

export interface AuthModule {
  readonly api: AuthApi;
  /** Route guard: signed in, and one of `roles` when any are given. */
  readonly guard: Guard;
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

export function createAuth(deps: { config: Config; db: Db; limiter: RateLimiter; notifications: Notifications; now?: () => number }): AuthModule {
  const service = new AuthService({ db: deps.db, config: deps.config, limiter: deps.limiter, notifications: deps.notifications, now: deps.now ?? Date.now });

  const guard: Guard = (...roles) => async (request) => {
    if (!request.principal) throw unauthorized();
    if (roles.length > 0 && !roles.includes(request.principal.role)) {
      await service.logSecurityEvent(request.principal.userId, 'rbac_denied', 'alert', request.ip, (request.headers['user-agent'] as string) ?? null, {
        requiredRoles: roles,
        userRole: request.principal.role,
        url: request.url,
      });
      throw forbidden('Access denied: insufficient permissions.');
    }
  };

  const requirePermission = (permission: Permission) => async (request: FastifyRequest) => {
    if (!request.principal) throw unauthorized();
    if (!hasPermission(request.principal.role, permission)) {
      await service.logSecurityEvent(request.principal.userId, 'rbac_denied', 'alert', request.ip, (request.headers['user-agent'] as string) ?? null, {
        requiredPermission: permission,
        userRole: request.principal.role,
        url: request.url,
      });
      throw forbidden(`Access denied: requires ${permission} permission.`);
    }
  };

  return {
    api: {
      userNames: (ids) => service.userNames(ids),
      createUser: (input) => service.createUser(input),
      findByEmail: async (email) => {
        const row = await repo.userByEmail(deps.db, email.trim().toLowerCase());
        return row ? { id: row.id, name: row.name, email: row.email, role: row.role } : null;
      },
      directory: (query) => directory(deps.db, query),
      counts: (role, since) => counts(deps.db, role, since),
      setStatus: (id, role, status) => setStatus(deps.db, id, role, status),
      issueTokenPair: (user, ctx) => service.issueTokens(user, ctx),
      rotateRefreshToken: (refreshToken, ctx) => service.rotateRefreshToken(refreshToken, ctx),
      revokeRefreshToken: (refreshToken, ctx) => service.revokeRefreshToken(refreshToken, ctx),
      verifyAccessToken: (token) => service.authenticate(token),
      requirePermission,
      logSecurityEvent: (userId, event, severity, ip, userAgent, details) =>
        service.logSecurityEvent(userId, event, severity, ip, userAgent, details),
    },
    guard,
    registerRoutes: (app) => registerAuthRoutes(app, { service, config: deps.config, guard }),
    registerWorker(registry) {
      registry.every('auth.purge', 15 * 60_000, async () => service.purgeExpired());
    },
  };
}
