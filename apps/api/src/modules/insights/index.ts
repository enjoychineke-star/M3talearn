import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { notFound, rateLimited } from '../../platform/errors.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { Level } from '../../platform/levels.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { GuidanceApi } from '../guidance/index.js';
import type { PlannerApi } from '../planner/index.js';
import type { QuizHistory, QuizzesApi } from '../quizzes/index.js';
import { HISTORY_DAYS } from '../quizzes/index.js';
import { buildAnalytics, buildDashboard, type Analytics, type Clock, type DashboardOverview, type FocusMark, type PlanInput } from './engine.js';
import { addDays, DEFAULT_TIME_ZONE, localDay, validTimeZone } from '../../platform/calendar.js';

/**
 * Insights module: the student dashboard and the analytics page. It stores nothing but the topics a student ticks
 * off by hand when there is no study plan; every number is worked out from the quizzes module's history and the
 * planner's sessions, for the day and time zone asked for.
 */
export interface InsightsModule {
  registerRoutes(app: FastifyInstance): void;
  registerWorker(registry: WorkerRegistry): void;
}

const tzQuery = z.object({ tz: z.string().max(64).optional() });
const focusParams = z.object({ id: z.string().min(1).max(100) });
const focusBody = z.object({ done: z.boolean() });

/** Unknown or missing zones fall back to UTC rather than failing the page. */
const zoneOf = (raw: unknown): string => {
  const { tz } = parse(tzQuery, raw);
  return (tz ? validTimeZone(tz) : null) ?? DEFAULT_TIME_ZONE;
};

export function createInsights(deps: { db: Db; limiter: RateLimiter; guard: Guard; quizzes: QuizzesApi; planner: PlannerApi; guidance: GuidanceApi; now?: () => Date }): InsightsModule {
  const now = deps.now ?? (() => new Date());
  const clockFor = (timeZone: string): Clock => ({ now: now(), timeZone });

  /** What the planner has for this student: today's sessions and the planned minutes of ticked ones over the history window. */
  async function planFor(userId: string, clock: Clock): Promise<PlanInput> {
    const day = localDay(clock.now, clock.timeZone);
    const [today, doneMinutes] = await Promise.all([deps.planner.sessionsOn(userId, day), deps.planner.doneMinutes(userId, addDays(day, -HISTORY_DAYS), day)]);
    return { today, doneMinutes };
  }

  /** The student's quizzes, over the subjects of their stream. A subject they have been quizzed in is never hidden. */
  async function historyFor(userId: string, level: Level | null): Promise<QuizHistory> {
    const [history, taken] = await Promise.all([deps.quizzes.history(userId, now(), level), deps.guidance.subjectsFor(userId, level)]);
    if (!taken) return history;
    return { ...history, topics: history.topics.filter((t) => taken.has(t.subject) || history.subjectScores[t.subject] !== undefined) };
  }

  /** 60 page loads a minute per student is far more than a person makes; it stops a script from hammering the history queries. */
  async function throttle(userId: string): Promise<void> {
    const gate = await deps.limiter.hit(`insights:${userId}`, 60, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }

  return {
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };

      app.get('/api/dashboard/overview', student, async (request): Promise<DashboardOverview> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const day = localDay(clock.now, clock.timeZone);
        const [history, plan, marks] = await Promise.all([
          historyFor(who.userId, who.level),
          planFor(who.userId, clock),
          deps.db.query<{ topic_id: string; done: boolean; marked_at: Date }>('SELECT topic_id, done, marked_at FROM focus_marks WHERE user_id = $1 AND day = $2', [who.userId, day]),
        ]);
        return buildDashboard(history, new Map<string, FocusMark>(marks.map((m) => [m.topic_id, { done: m.done, at: m.marked_at }])), who.name, clock, plan, who.level);
      });

      app.post('/api/dashboard/focus/:id', student, async (request, reply) => {
        const who = principalOf(request);
        const { id } = parse(focusParams, request.params);
        const { done } = parse(focusBody, request.body);
        await throttle(who.userId);
        const zone = zoneOf(request.query);
        // A planned session is ticked in the planner; anything else is a topic from the fallback list.
        if (await deps.planner.tick(who.userId, id, done)) return reply.code(204).send();
        const topics = await deps.quizzes.topics();
        if (!topics.some((t) => t.id === id)) throw notFound('That topic does not exist.');
        const day = localDay(now(), zone);
        await deps.db.query(
          `INSERT INTO focus_marks (user_id, day, topic_id, done, marked_at) VALUES ($1, $2, $3, $4, $5)
           ON CONFLICT (user_id, day, topic_id) DO UPDATE SET done = EXCLUDED.done, marked_at = EXCLUDED.marked_at`,
          [who.userId, day, id, done, now()],
        );
        return reply.code(204).send();
      });

      app.get('/api/analytics', student, async (request): Promise<Analytics> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const [history, plan] = await Promise.all([historyFor(who.userId, who.level), planFor(who.userId, clock)]);
        return buildAnalytics(history, clock, plan, who.level);
      });
    },
    registerWorker(registry) {
      registry.every('insights.purge', 6 * 60 * 60_000, async () => {
        await deps.db.query(`DELETE FROM focus_marks WHERE day < (now() - interval '14 days')::date`);
      });
    },
  };
}
