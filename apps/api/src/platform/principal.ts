export type Role = 'student' | 'teacher' | 'admin';

/** Who is making the request. Set by the auth module from the session cookie; every other module only reads it. */
export interface Principal {
  readonly userId: string;
  readonly role: Role;
  readonly name: string;
  readonly sessionId: string;
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}
