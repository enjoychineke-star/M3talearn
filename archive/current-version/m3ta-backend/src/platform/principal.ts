export type Role = 'student' | 'teacher' | 'admin';

export type Permission =
  | 'quiz:attempt'
  | 'quiz:generate'
  | 'quiz:review'
  | 'notes:read_write'
  | 'flashcards:manage'
  | 'classes:join'
  | 'classes:manage'
  | 'essays:submit'
  | 'essays:grade'
  | 'essays:override'
  | 'tutor:interact'
  | 'integrations:manage'
  | 'assessment:submit'
  | 'community:participate'
  | 'admin:users'
  | 'admin:schools'
  | 'admin:billing'
  | 'admin:audit_logs'
  | 'admin:announcements';

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[]> = {
  student: [
    'quiz:attempt',
    'notes:read_write',
    'flashcards:manage',
    'classes:join',
    'essays:submit',
    'tutor:interact',
    'integrations:manage',
    'assessment:submit',
    'community:participate',
  ],
  teacher: [
    'quiz:attempt',
    'quiz:generate',
    'quiz:review',
    'notes:read_write',
    'flashcards:manage',
    'classes:manage',
    'essays:grade',
    'essays:override',
    'tutor:interact',
    'integrations:manage',
    'community:participate',
  ],
  admin: [
    'quiz:attempt',
    'quiz:generate',
    'quiz:review',
    'notes:read_write',
    'flashcards:manage',
    'classes:manage',
    'classes:join',
    'essays:submit',
    'essays:grade',
    'essays:override',
    'tutor:interact',
    'integrations:manage',
    'assessment:submit',
    'community:participate',
    'admin:users',
    'admin:schools',
    'admin:billing',
    'admin:audit_logs',
    'admin:announcements',
  ],
};

export function hasPermission(role: Role, permission: Permission): boolean {
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

/** Who is making the request. Set by the auth module from the session cookie or JWT; every other module only reads it. */
export interface Principal {
  readonly userId: string;
  readonly role: Role;
  readonly name: string;
  readonly sessionId: string;
  readonly permissions?: readonly Permission[];
}

declare module 'fastify' {
  interface FastifyRequest {
    principal: Principal | null;
  }
}
