import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import {
  launchLtiSession,
  listLtiPlatforms,
  ltiGradePassbackBody,
  ltiLaunchBody,
  registerLtiPlatform,
  registerLtiPlatformBody,
  syncLtiGradePassback,
  type LtiGradeSyncResult,
  type LtiLaunchSession,
  type LtiPlatformRecord,
  type LtiPlatformType,
} from './lti.js';
import {
  connectBody,
  IntegrationsService,
  providerParam,
  SUPPORTED_PROVIDERS,
  syncBody,
  type ConnectInput,
  type IntegrationProvider,
  type ProviderStatus,
  type SyncInput,
  type SyncLogEntry,
  type SyncResult,
} from './service.js';

export type {
  ConnectInput,
  IntegrationProvider,
  LtiGradeSyncResult,
  LtiLaunchSession,
  LtiPlatformRecord,
  LtiPlatformType,
  ProviderStatus,
  SyncInput,
  SyncLogEntry,
  SyncResult,
};

export { connectBody, providerParam, SUPPORTED_PROVIDERS, syncBody };

/**
 * Public API for the Integrations module.
 * Other modules (planner, notes, tutor) use this interface to dispatch external ecosystem syncs.
 */
export interface IntegrationsApi {
  listProviders(userId: string): Promise<ProviderStatus[]>;
  createStudyMeeting(
    userId: string,
    provider: 'zoom' | 'microsoft_teams',
    topic: string,
  ): Promise<{ joinUrl: string; meetingId: string; passcode: string }>;
  syncTimetableToCalendar(userId: string, eventsCount: number): Promise<{ ok: boolean; summary: string }>;
}

export interface IntegrationsModule {
  readonly api: IntegrationsApi;
  registerRoutes(app: FastifyInstance): void;
}

const providerParams = z.object({ provider: providerParam });
const logsQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(20) });
const ltiInstQuery = z.object({ institutionId: z.string().uuid() });

export function createIntegrations(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  auth?: AuthApi;
}): IntegrationsModule {
  const service = new IntegrationsService({ db: deps.db, limiter: deps.limiter });

  return {
    api: {
      listProviders: (userId) => service.listProviders(userId),
      createStudyMeeting: (userId, provider, topic) => service.createStudyMeeting(userId, provider, topic),
      syncTimetableToCalendar: (userId, eventsCount) => service.syncTimetableToCalendar(userId, eventsCount),
    },
    registerRoutes(app) {
      const studentOrTeacher = { preHandler: deps.guard('student', 'teacher', 'admin') };
      const user = (request: Parameters<typeof principalOf>[0]): string => principalOf(request).userId;
      const providerOf = (request: { params: unknown }): IntegrationProvider =>
        parse(providerParams, request.params).provider;

      app.get('/api/integrations', studentOrTeacher, async (request) => ({
        providers: await service.listProviders(user(request)),
      }));

      app.post('/api/integrations/:provider/connect', studentOrTeacher, async (request, reply) => {
        const provider = providerOf(request);
        const body = parse(connectBody, request.body);
        return reply.code(201).send(await service.connect(user(request), provider, body));
      });

      app.delete('/api/integrations/:provider', studentOrTeacher, async (request) => {
        const provider = providerOf(request);
        return service.disconnect(user(request), provider);
      });

      app.post('/api/integrations/:provider/sync', studentOrTeacher, async (request) => {
        const provider = providerOf(request);
        const body = request.body ? parse(syncBody, request.body) : undefined;
        return service.sync(user(request), provider, body);
      });

      app.get('/api/integrations/logs', studentOrTeacher, async (request) => {
        const query = parse(logsQuery, request.query);
        return { logs: await service.listLogs(user(request), query.limit) };
      });

      // Phase 6: LMS Interoperability (LTI 1.3 Advantage)
      const staff = { preHandler: deps.guard('teacher', 'admin') };
      app.get('/api/integrations/lti/platforms', staff, async (request) => {
        const query = parse(ltiInstQuery, request.query);
        return { platforms: await listLtiPlatforms(deps.db, query.institutionId) };
      });
      app.post('/api/integrations/lti/platforms', staff, async (request, reply) => {
        const body = parse(registerLtiPlatformBody, request.body);
        return reply.code(201).send(await registerLtiPlatform(deps.db, body));
      });
      app.post('/api/integrations/lti/launch', async (request) => {
        const body = parse(ltiLaunchBody, request.body);
        return launchLtiSession(deps.db, deps.auth, body);
      });
      app.post('/api/integrations/lti/grades', staff, async (request) => {
        const body = parse(ltiGradePassbackBody, request.body);
        return syncLtiGradePassback(deps.db, body);
      });
    },
  };
}
