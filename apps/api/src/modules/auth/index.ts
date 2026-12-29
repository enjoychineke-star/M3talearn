import type { FastifyInstance } from 'fastify';
import type { Config } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { AppError, forbidden, unauthorized } from '../../platform/errors.js';
import type { Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { Level } from '../../platform/levels.js';
import type { Role } from '../../platform/principal.js';
import type { Notifications } from '../notifications/index.js';
import { counts, directory, setStatus, type AccountCounts, type AccountState, type DirectoryEntry, type DirectoryQuery, type DirectoryRole } from './directory.js';
import * as repo from './repo.js';
import { registerAuthRoutes } from './routes.js';
import { AuthService, type PublicUser } from './service.js';

export { emailSchema, nameSchema } from './schemas.js';

export type { PublicUser } from './service.js';
export type { AccountCounts, AccountState, DirectoryEntry, DirectoryQuery, DirectoryRole, DirectorySort } from './directory.js';

/**
 * Auth module: accounts, sessions, two-factor, password reset, and the "who is this request?" check that every
 * other module relies on. It owns the users/sessions/mfa tables; everything else asks through this interface.
 */
export interface AuthApi {
  /** Display names for user ids. Unknown ids are left out of the map. */
  userNames(ids: readonly string[]): Promise<Map<string, string>>;
  /** Name, class and role for user ids. Unknown ids are left out. */
  profiles(ids: readonly string[]): Promise<Map<string, Profile>>;
  /** Where to write to someone. Only for sending that person an e-mail or a payment receipt; never show it to others. */
  contact(id: string): Promise<{ name: string; email: string } | null>;
  /** Where to write to the admins about something urgent. */
  adminContacts(): Promise<Array<{ name: string; email: string }>>;
  /** Creates an account with any role (CLI, and later the admin module). Sign-up on the web only makes students. */
  createUser(input: { email: string; name: string; role: Role; password: string; level?: Level | null }): Promise<PublicUser>;
  /** Makes a teacher account and e-mails them a link to choose their password. */
  inviteTeacher(input: { email: string; name: string }): Promise<PublicUser>;
  /** Looks an account up by e-mail (operator tools only). */
  findByEmail(email: string): Promise<PublicUser | null>;
  /** Teachers or students, filtered, sorted and paged. No e-mail addresses are ever returned. */
  directory(query: DirectoryQuery): Promise<{ rows: DirectoryEntry[]; total: number }>;
  /** Head-counts for the admin overview. `activeSince` counts active accounts seen at or after `since`. */
  counts(role: DirectoryRole, since: Date): Promise<AccountCounts>;
  /** Suspends or re-activates a teacher or student (null when there is no such one). Suspending ends their sessions at once. */
  setStatus(id: string, role: DirectoryRole, status: AccountState): Promise<{ id: string; name: string; status: AccountState } | null>;
}

export interface Profile {
  readonly name: string;
  readonly role: Role;
  readonly level: Level | null;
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
    if (service.emailRequired && !request.principal.emailVerified) throw new AppError(403, 'email_unverified', 'Confirm your e-mail address to continue.');
    if (roles.length > 0 && !roles.includes(request.principal.role)) throw forbidden();
  };

  /** For the few pages a person needs before their address is confirmed. */
  const signedIn: Guard = () => async (request) => {
    if (!request.principal) throw unauthorized();
  };

  return {
    api: {
      userNames: (ids) => service.userNames(ids),
      profiles: (ids) => repo.profiles(deps.db, ids),
      contact: (id) => repo.contact(deps.db, id),
      adminContacts: () => deps.db.query<{ name: string; email: string }>(`SELECT name, email FROM users WHERE role = 'admin' AND status = 'active' ORDER BY created_at LIMIT 10`),
      createUser: (input) => service.createUser(input),
      inviteTeacher: (input) => service.inviteTeacher(input),
      findByEmail: async (email) => {
        const row = await repo.userByEmail(deps.db, email.trim().toLowerCase());
        return row ? { id: row.id, name: row.name, email: row.email, role: row.role, level: row.level } : null;
      },
      directory: (query) => directory(deps.db, query),
      counts: (role, since) => counts(deps.db, role, since),
      setStatus: (id, role, status) => setStatus(deps.db, id, role, status),
    },
    guard,
    registerRoutes: (app) => registerAuthRoutes(app, { service, config: deps.config, guard, signedIn }),
    registerWorker(registry) {
      registry.every('auth.purge', 15 * 60_000, async () => service.purgeExpired());
    },
  };
}
