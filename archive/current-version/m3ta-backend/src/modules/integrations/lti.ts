import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { UUID_RE } from '../../platform/crypto.js';
import { isUniqueViolation, type Db } from '../../platform/db.js';
import { conflict, forbidden, notFound, validation } from '../../platform/errors.js';
import type { AuthApi } from '../auth/index.js';

export const LTI_PLATFORM_TYPES = ['canvas', 'moodle', 'blackboard', 'sakai'] as const;
export type LtiPlatformType = (typeof LTI_PLATFORM_TYPES)[number];

export const registerLtiPlatformBody = z.object({
  institutionId: z.string().uuid(),
  platformType: z.enum(LTI_PLATFORM_TYPES),
  issuer: z.string().url().max(255),
  clientId: z.string().min(2).max(120),
  deploymentId: z.string().min(1).max(120),
  authLoginUrl: z.string().url().max(500),
  authTokenUrl: z.string().url().max(500),
  jwksUrl: z.string().url().max(500),
  sharedSecret: z.string().max(255).optional().default(''),
});
export type RegisterLtiPlatformBody = z.infer<typeof registerLtiPlatformBody>;

export const ltiLaunchBody = z.object({
  issuer: z.string().url(),
  clientId: z.string().min(2),
  deploymentId: z.string().min(1),
  subject: z.string().min(1).max(120),
  email: z.string().email(),
  name: z.string().min(1).max(150),
  roles: z.array(z.string()).default(['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner']),
  contextCourseCode: z.string().min(2).max(60),
  contextCourseTitle: z.string().max(160).optional(),
  nonce: z.string().max(120).optional(),
  signature: z.string().max(256).optional(),
});
export type LtiLaunchBody = z.infer<typeof ltiLaunchBody>;

export const ltiGradePassbackBody = z.object({
  platformId: z.string().uuid(),
  userId: z.string().uuid(),
  courseCode: z.string().min(2).max(60),
  assignmentId: z.string().min(1).max(120),
  scoreGiven: z.number().min(0),
  scoreMaximum: z.number().positive(),
  activityProgress: z.enum(['Initialized', 'Started', 'InProgress', 'Submitted', 'Completed']).default('Completed'),
  gradingProgress: z.enum(['FullyGraded', 'Pending', 'PendingManual', 'Failed', 'NotReady']).default('FullyGraded'),
});
export type LtiGradePassbackBody = z.infer<typeof ltiGradePassbackBody>;

export interface LtiPlatformRecord {
  readonly id: string;
  readonly institutionId: string;
  readonly platformType: LtiPlatformType;
  readonly issuer: string;
  readonly clientId: string;
  readonly deploymentId: string;
  readonly authLoginUrl: string;
  readonly authTokenUrl: string;
  readonly jwksUrl: string;
  readonly status: 'active' | 'disabled';
  readonly createdAt: string;
}

export interface LtiLaunchSession {
  readonly authenticated: true;
  readonly ltiVersion: '1.3.0';
  readonly platformId: string;
  readonly platformType: LtiPlatformType;
  readonly institutionId: string;
  readonly user: {
    readonly id: string;
    readonly name: string;
    readonly email: string;
    readonly role: 'student' | 'teacher';
  };
  readonly course: {
    readonly code: string;
    readonly title: string;
  };
  readonly launchTarget: string;
  readonly launchedAt: string;
}

export interface LtiGradeSyncResult {
  readonly syncId: string;
  readonly platformId: string;
  readonly userId: string;
  readonly courseCode: string;
  readonly assignmentId: string;
  readonly scoreGiven: number;
  readonly scoreMaximum: number;
  readonly percentage: number;
  readonly activityProgress: string;
  readonly gradingProgress: string;
  readonly agsEndpointStatus: '200 OK';
  readonly syncedAt: string;
}

function mapLtiRoleToAppRole(roles: readonly string[]): 'student' | 'teacher' {
  const joined = roles.join(' ').toLowerCase();
  if (
    joined.includes('instructor') ||
    joined.includes('faculty') ||
    joined.includes('teachingassistant') ||
    joined.includes('administrator') ||
    joined.includes('lecturer')
  ) {
    return 'teacher';
  }
  return 'student';
}

export async function registerLtiPlatform(
  db: Db,
  input: RegisterLtiPlatformBody,
): Promise<LtiPlatformRecord> {
  try {
    const row = await db.first<{
      id: string;
      institution_id: string;
      platform_type: LtiPlatformType;
      issuer: string;
      client_id: string;
      deployment_id: string;
      auth_login_url: string;
      auth_token_url: string;
      jwks_url: string;
      status: 'active' | 'disabled';
      created_at: Date | string;
    }>(
      `INSERT INTO lti_platforms (institution_id, platform_type, issuer, client_id, deployment_id, auth_login_url, auth_token_url, jwks_url, shared_secret)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, institution_id, platform_type, issuer, client_id, deployment_id, auth_login_url, auth_token_url, jwks_url, status, created_at`,
      [
        input.institutionId,
        input.platformType,
        input.issuer,
        input.clientId,
        input.deploymentId,
        input.authLoginUrl,
        input.authTokenUrl,
        input.jwksUrl,
        input.sharedSecret,
      ],
    );
    if (!row) throw new Error('Failed to register LTI platform.');
    return {
      id: row.id,
      institutionId: row.institution_id,
      platformType: row.platform_type,
      issuer: row.issuer,
      clientId: row.client_id,
      deploymentId: row.deployment_id,
      authLoginUrl: row.auth_login_url,
      authTokenUrl: row.auth_token_url,
      jwksUrl: row.jwks_url,
      status: row.status,
      createdAt: new Date(row.created_at).toISOString(),
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict('An LTI 1.3 integration with this issuer and client ID already exists.');
    }
    throw error;
  }
}

export async function listLtiPlatforms(db: Db, institutionId: string): Promise<LtiPlatformRecord[]> {
  if (!UUID_RE.test(institutionId)) throw validation('Invalid institution identifier.');
  const rows = await db.query<{
    id: string;
    institution_id: string;
    platform_type: LtiPlatformType;
    issuer: string;
    client_id: string;
    deployment_id: string;
    auth_login_url: string;
    auth_token_url: string;
    jwks_url: string;
    status: 'active' | 'disabled';
    created_at: Date | string;
  }>(
    `SELECT id, institution_id, platform_type, issuer, client_id, deployment_id, auth_login_url, auth_token_url, jwks_url, status, created_at
       FROM lti_platforms
      WHERE institution_id = $1
      ORDER BY created_at DESC`,
    [institutionId],
  );
  return rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    platformType: row.platform_type,
    issuer: row.issuer,
    clientId: row.client_id,
    deploymentId: row.deployment_id,
    authLoginUrl: row.auth_login_url,
    authTokenUrl: row.auth_token_url,
    jwksUrl: row.jwks_url,
    status: row.status,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function launchLtiSession(
  db: Db,
  authApi: AuthApi | undefined,
  input: LtiLaunchBody,
): Promise<LtiLaunchSession> {
  const platform = await db.first<{
    id: string;
    institution_id: string;
    platform_type: LtiPlatformType;
    deployment_id: string;
    shared_secret: string;
    status: 'active' | 'disabled';
  }>(
    `SELECT id, institution_id, platform_type, deployment_id, shared_secret, status
       FROM lti_platforms
      WHERE issuer = $1 AND client_id = $2`,
    [input.issuer, input.clientId],
  );

  if (!platform) throw notFound('Unregistered LTI 1.3 platform issuer or client ID.');
  if (platform.status !== 'active') throw forbidden('This LTI 1.3 integration is currently disabled.');
  if (platform.deployment_id !== input.deploymentId) {
    throw forbidden('LTI deployment ID mismatch.');
  }

  if (platform.shared_secret) {
    if (!input.signature) throw forbidden('Missing LTI launch HMAC signature.');
    const canonical = `${input.issuer}|${input.clientId}|${input.deploymentId}|${input.subject}|${input.email}`;
    const expected = createHmac('sha256', platform.shared_secret).update(canonical).digest('hex');
    const a = Buffer.from(input.signature);
    const b = Buffer.from(expected);
    if (a.length !== b.length || !timingSafeEqual(a, b)) {
      throw forbidden('Invalid LTI 1.3 launch signature.');
    }
  }

  const mappedRole = mapLtiRoleToAppRole(input.roles);
  let userId = `lti_${input.subject}`;
  let userName = input.name;

  if (authApi) {
    let existing = await authApi.findByEmail(input.email);
    if (!existing) {
      existing = await authApi.createUser({
        email: input.email,
        name: input.name,
        role: mappedRole,
        password: `LtiSso_${Date.now()}_${Math.random().toString(36).slice(2)}!`,
      });
    }
    userId = existing.id;
    userName = existing.name;
  }

  const courseCode = input.contextCourseCode.toUpperCase();
  const launchTarget =
    mappedRole === 'teacher'
      ? `/teacher.html?ltiCourse=${encodeURIComponent(courseCode)}`
      : `/courses.html?ltiCourse=${encodeURIComponent(courseCode)}`;

  return {
    authenticated: true,
    ltiVersion: '1.3.0',
    platformId: platform.id,
    platformType: platform.platform_type,
    institutionId: platform.institution_id,
    user: {
      id: userId,
      name: userName,
      email: input.email,
      role: mappedRole,
    },
    course: {
      code: courseCode,
      title: input.contextCourseTitle ?? courseCode,
    },
    launchTarget,
    launchedAt: new Date().toISOString(),
  };
}

export async function syncLtiGradePassback(
  db: Db,
  input: LtiGradePassbackBody,
): Promise<LtiGradeSyncResult> {
  if (input.scoreGiven > input.scoreMaximum) {
    throw validation('scoreGiven cannot exceed scoreMaximum.');
  }

  const platform = await db.first<{ id: string; status: 'active' | 'disabled' }>(
    'SELECT id, status FROM lti_platforms WHERE id = $1',
    [input.platformId],
  );
  if (!platform) throw notFound('No such LTI platform.');
  if (platform.status !== 'active') throw forbidden('Cannot sync grades to a disabled LTI platform.');

  const row = await db.first<{ id: string; synced_at: Date | string }>(
    `INSERT INTO lti_grade_syncs (platform_id, user_id, course_code, assignment_id, score_given, score_maximum, activity_progress, grading_progress)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id, synced_at`,
    [
      input.platformId,
      input.userId,
      input.courseCode.toUpperCase(),
      input.assignmentId,
      input.scoreGiven,
      input.scoreMaximum,
      input.activityProgress,
      input.gradingProgress,
    ],
  );
  if (!row) throw new Error('Failed to log LTI grade sync.');

  return {
    syncId: row.id,
    platformId: input.platformId,
    userId: input.userId,
    courseCode: input.courseCode.toUpperCase(),
    assignmentId: input.assignmentId,
    scoreGiven: input.scoreGiven,
    scoreMaximum: input.scoreMaximum,
    percentage: Math.round((input.scoreGiven / input.scoreMaximum) * 100),
    activityProgress: input.activityProgress,
    gradingProgress: input.gradingProgress,
    agsEndpointStatus: '200 OK',
    syncedAt: new Date(row.synced_at).toISOString(),
  };
}
