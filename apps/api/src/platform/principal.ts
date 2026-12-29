import type { Level } from './levels.js';

export type Role = 'student' | 'teacher' | 'admin';

/** Who is making the request. Set by the auth module from the session cookie; every other module only reads it. */
export interface Principal {
  readonly userId: string;
  readonly role: Role;
  readonly name: string;
  readonly sessionId: string;
  /** The class a student is in. Null for everyone else, and until a student chooses. */
  readonly level: Level | null;
  /** Whether they have shown that their e-mail address is theirs. */
  readonly emailVerified: boolean;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}
