import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { DEFAULT_TIME_ZONE, validTimeZone } from '../../platform/calendar.js';
import type { Db } from '../../platform/db.js';
import { notFound } from '../../platform/errors.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { doneBody, generateBody, PlannerService, type PlannedSession } from './service.js';

export type { PlannedSession } from './service.js';

/**
 * Planner module: a student's weekly study plan. It owns the plan and its sessions. The dashboard asks it what is
 * planned today and how much planned study was done, through this interface.
 */
export interface PlannerApi {
  /** The sessions planned on a calendar day ("YYYY-MM-DD"), earliest first. */
  sessionsOn(userId: string, day: string): Promise<PlannedSession[]>;
  /** Planned minutes of ticked sessions per day, from `from` to `to` inclusive. */
  doneMinutes(userId: string, from: string, to: string): Promise<Map<string, number>>;
  /** Ticks or un-ticks a session; false when it is not this student's. */
  tick(userId: string, sessionId: string, done: boolean): Promise<boolean>;
}

export interface PlannerModule {
  readonly api: PlannerApi;
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

const query = z.object({ tz: z.string().max(64).optional() });
const sessionParams = z.object({ id: z.string().min(1).max(64) });

/** Unknown or missing zones fall back to UTC rather than failing the page. */
const zoneOf = (raw: unknown): string => {
  const { tz } = parse(query, raw);
  return (tz ? validTimeZone(tz) : null) ?? DEFAULT_TIME_ZONE;
};

export function createPlanner(deps: { db: Db; limiter: RateLimiter; guard: Guard; quizzes: QuizzesApi; now?: () => Date }): PlannerModule {
  const service = new PlannerService(deps.db, deps.limiter, deps.quizzes, deps.now ?? (() => new Date()));
  return {
    api: {
      sessionsOn: (userId, day) => service.sessionsOn(userId, day),
      doneMinutes: (userId, from, to) => service.doneMinutes(userId, from, to),
      tick: (userId, sessionId, done) => service.tick(userId, sessionId, done),
    },
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      app.get('/api/planner/current', student, async (request) => {
        const plan = await service.current(principalOf(request).userId, zoneOf(request.query));
        if (!plan) throw notFound('You have no plan for this week yet.');
        return plan;
      });
      app.post('/api/planner/generate', student, async (request) => service.generate(principalOf(request).userId, zoneOf(request.query), parse(generateBody, request.body)));
      app.post('/api/planner/sessions/:id', student, async (request, reply) => {
        await service.setDone(principalOf(request).userId, parse(sessionParams, request.params).id, parse(doneBody, request.body).done);
        return reply.code(204).send();
      });

      // Canonical REST /api/study-plans
      app.get('/api/study-plans/current', student, async (request) => {
        const plan = await service.current(principalOf(request).userId, zoneOf(request.query));
        if (!plan) throw notFound('You have no plan for this week yet.');
        return plan;
      });
      app.post('/api/study-plans/generate', student, async (request) => service.generate(principalOf(request).userId, zoneOf(request.query), parse(generateBody, request.body)));
      app.patch('/api/study-plans/sessions/:id', student, async (request, reply) => {
        await service.setDone(principalOf(request).userId, parse(sessionParams, request.params).id, parse(doneBody, request.body).done);
        return reply.code(204).send();
      });
      app.post('/api/study-plans/sessions/:id', student, async (request, reply) => {
        await service.setDone(principalOf(request).userId, parse(sessionParams, request.params).id, parse(doneBody, request.body).done);
        return reply.code(204).send();
      });
    },
    registerWorker(registry) {
      registry.every('planner.purge', 24 * 60 * 60_000, () => service.purge());
    },
  };
}
