import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CacheStore } from '../../platform/cache.js';
import type { Db } from '../../platform/db.js';
import { notFound, rateLimited } from '../../platform/errors.js';
import { parse, principalOf, type Guard } from '../../platform/http.js';
import type { WorkerRegistry } from '../../platform/jobs.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AssessmentApi } from '../assessment/index.js';
import type { PlannerApi } from '../planner/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { HISTORY_DAYS } from '../quizzes/index.js';
import {
  buildAnalytics,
  buildDashboard,
  buildEarlyWarningReport,
  buildMacroCurriculumHeatmap,
  buildNationalBenchmark,
  buildPredictedScore,
  buildWeakTopicsDiagnostic,
  type Analytics,
  type Clock,
  type DashboardOverview,
  type EarlyWarningView,
  type FlaggedSubjectRisk,
  type FocusMark,
  type HeatmapTopicNode,
  type MacroCurriculumHeatmapView,
  type NationalBenchmarkView,
  type PlanInput,
  type PredictedScoreView,
  type RiskLevel,
  type SubjectBenchmark,
  type WeakTopicsDiagnosticView,
} from './engine.js';
import { addDays, DEFAULT_TIME_ZONE, localDay, validTimeZone } from '../../platform/calendar.js';

export {
  buildNationalBenchmark,
  buildEarlyWarningReport,
  buildMacroCurriculumHeatmap,
  type NationalBenchmarkView,
  type SubjectBenchmark,
  type EarlyWarningView,
  type RiskLevel,
  type FlaggedSubjectRisk,
  type MacroCurriculumHeatmapView,
  type HeatmapTopicNode,
} from './engine.js';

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
const benchmarkQuery = z.object({
  tz: z.string().max(64).optional(),
  cohortAverage: z.coerce.number().min(0).max(100).optional(),
});
const focusParams = z.object({ id: z.string().min(1).max(60) });
const focusBody = z.object({ done: z.boolean() });

/** Unknown or missing zones fall back to UTC rather than failing the page. */
const zoneOf = (raw: unknown): string => {
  const { tz } = parse(tzQuery, raw);
  return (tz ? validTimeZone(tz) : null) ?? DEFAULT_TIME_ZONE;
};

export function createInsights(deps: {
  db: Db;
  limiter: RateLimiter;
  guard: Guard;
  quizzes: QuizzesApi;
  planner: PlannerApi;
  assessment?: AssessmentApi;
  cache?: CacheStore;
  now?: () => Date;
}): InsightsModule {
  const now = deps.now ?? (() => new Date());
  const clockFor = (timeZone: string): Clock => ({ now: now(), timeZone });

  /** What the planner has for this student: today's sessions and the planned minutes of ticked ones over the history window. */
  async function planFor(userId: string, clock: Clock): Promise<PlanInput> {
    const day = localDay(clock.now, clock.timeZone);
    const [today, doneMinutes] = await Promise.all([deps.planner.sessionsOn(userId, day), deps.planner.doneMinutes(userId, addDays(day, -HISTORY_DAYS), day)]);
    return { today, doneMinutes };
  }

  /** 60 page loads a minute per student is far more than a person makes; it stops a script from hammering the history queries. */
  async function throttle(userId: string): Promise<void> {
    const gate = await deps.limiter.hit(`insights:${userId}`, 60, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }

  return {
    registerRoutes(app) {
      const student = { preHandler: deps.guard('student') };
      const signedIn = { preHandler: deps.guard('student', 'teacher', 'admin') };

      app.get('/api/dashboard/overview', student, async (request): Promise<DashboardOverview> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const day = localDay(clock.now, clock.timeZone);
        const [history, plan, marks, assessmentProfile] = await Promise.all([
          deps.quizzes.history(who.userId, clock.now),
          planFor(who.userId, clock),
          deps.db.query<{ topic_id: string; done: boolean; marked_at: Date }>('SELECT topic_id, done, marked_at FROM focus_marks WHERE user_id = $1 AND day = $2', [who.userId, day]),
          deps.assessment ? deps.assessment.getProfileForDashboard(who.userId) : Promise.resolve(null),
        ]);
        return buildDashboard(history, new Map<string, FocusMark>(marks.map((m) => [m.topic_id, { done: m.done, at: m.marked_at }])), who.name, clock, plan, assessmentProfile);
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
        const [history, plan] = await Promise.all([deps.quizzes.history(who.userId, clock.now), planFor(who.userId, clock)]);
        return buildAnalytics(history, clock, plan);
      });

      app.get('/api/analytics/overview', student, async (request): Promise<Analytics> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const [history, plan] = await Promise.all([deps.quizzes.history(who.userId, clock.now), planFor(who.userId, clock)]);
        return buildAnalytics(history, clock, plan);
      });

      app.get('/api/analytics/predicted-score', student, async (request): Promise<PredictedScoreView> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const [history, plan] = await Promise.all([deps.quizzes.history(who.userId, clock.now), planFor(who.userId, clock)]);
        const analytics = buildAnalytics(history, clock, plan);
        return buildPredictedScore(analytics);
      });

      app.get('/api/analytics/weak-topics', student, async (request): Promise<WeakTopicsDiagnosticView> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const [history, plan] = await Promise.all([deps.quizzes.history(who.userId, clock.now), planFor(who.userId, clock)]);
        const analytics = buildAnalytics(history, clock, plan);
        return buildWeakTopicsDiagnostic(analytics);
      });

      // Phase 4: Population-Scale AI Learning Analytics
      app.get('/api/analytics/benchmarks', student, async (request): Promise<NationalBenchmarkView> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const { cohortAverage } = parse(benchmarkQuery, request.query);
        const clock = clockFor(zoneOf(request.query));

        const compute = async () => {
          const [history, plan] = await Promise.all([
            deps.quizzes.history(who.userId, clock.now),
            planFor(who.userId, clock),
          ]);
          const analytics = buildAnalytics(history, clock, plan);
          return buildNationalBenchmark(analytics, cohortAverage);
        };

        if (deps.cache) {
          const cacheKey = `analytics:benchmarks:${who.userId}:${cohortAverage ?? 'nat'}`;
          return deps.cache.wrap(cacheKey, 60, compute);
        }
        return compute();
      });

      app.get('/api/analytics/early-warning', student, async (request): Promise<EarlyWarningView> => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));

        const compute = async () => {
          const [history, plan] = await Promise.all([
            deps.quizzes.history(who.userId, clock.now),
            planFor(who.userId, clock),
          ]);
          const analytics = buildAnalytics(history, clock, plan);
          return buildEarlyWarningReport(analytics, history, clock);
        };

        if (deps.cache) {
          const cacheKey = `analytics:early-warning:${who.userId}`;
          return deps.cache.wrap(cacheKey, 60, compute);
        }
        return compute();
      });

      app.get('/api/analytics/macro-heatmap', signedIn, async (): Promise<MacroCurriculumHeatmapView> => {
        const compute = async () => {
          const topics = await deps.quizzes.topics();
          return buildMacroCurriculumHeatmap(topics);
        };

        if (deps.cache) {
          return deps.cache.wrap('analytics:macro-heatmap', 300, compute);
        }
        return compute();
      });

      // Mobile Home Screen & Lock Screen Widgets Endpoint (Jetpack Glance & WidgetKit)
      app.get('/api/widgets/summary', student, async (request) => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const day = localDay(clock.now, clock.timeZone);
        const [history, plan, marks, assessmentProfile] = await Promise.all([
          deps.quizzes.history(who.userId, clock.now),
          planFor(who.userId, clock),
          deps.db.query<{ topic_id: string; done: boolean; marked_at: Date }>(
            'SELECT topic_id, done, marked_at FROM focus_marks WHERE user_id = $1 AND day = $2',
            [who.userId, day],
          ),
          deps.assessment ? deps.assessment.getProfileForDashboard(who.userId) : Promise.resolve(null),
        ]);
        const dashboard = buildDashboard(
          history,
          new Map<string, FocusMark>(marks.map((m) => [m.topic_id, { done: m.done, at: m.marked_at }])),
          who.name,
          clock,
          plan,
          assessmentProfile,
        );

        return {
          streak: {
            days: dashboard.streak.days,
            protected: dashboard.streak.days > 0,
          },
          todayStudy: {
            minutes: dashboard.studyToday.minutes,
            targetMinutes: assessmentProfile?.studyDurationMinutes ?? 60,
          },
          predictedGpa: {
            value: Number(dashboard.predictedGpa.value.toFixed(2)),
            scale: dashboard.predictedGpa.scale,
          },
          confidencePercent: Math.round(dashboard.confidence.percent),
          focusTopics: dashboard.focus.slice(0, 3).map((f) => ({
            id: f.id,
            name: f.name,
            subject: f.subject,
            done: f.done,
          })),
          preferredStudyWindow: assessmentProfile?.preferredStudyPeriod ?? 'evening',
          updatedAt: clock.now.toISOString(),
        };
      });

      // Mobile Offline-First Synchronization Protocol
      app.get('/api/sync/bootstrap', student, async (request) => {
        const who = principalOf(request);
        await throttle(who.userId);
        const clock = clockFor(zoneOf(request.query));
        const day = localDay(clock.now, clock.timeZone);
        const [history, plan, marks, assessmentProfile, topics] = await Promise.all([
          deps.quizzes.history(who.userId, clock.now),
          planFor(who.userId, clock),
          deps.db.query<{ topic_id: string; done: boolean; marked_at: Date }>(
            'SELECT topic_id, done, marked_at FROM focus_marks WHERE user_id = $1 AND day = $2',
            [who.userId, day],
          ),
          deps.assessment ? deps.assessment.getProfileForDashboard(who.userId) : Promise.resolve(null),
          deps.quizzes.topics(),
        ]);
        const dashboard = buildDashboard(
          history,
          new Map<string, FocusMark>(marks.map((m) => [m.topic_id, { done: m.done, at: m.marked_at }])),
          who.name,
          clock,
          plan,
          assessmentProfile,
        );

        return {
          version: '1.0',
          syncedAt: clock.now.toISOString(),
          student: {
            id: who.userId,
            name: who.name,
            gradeLevel: assessmentProfile?.gradeLevel ?? 'SS 2',
            careerInterest: assessmentProfile?.careerInterest ?? 'STEM & Arts',
          },
          today: {
            date: day,
            studyWindow: assessmentProfile?.preferredStudyPeriod ?? 'evening',
            targetMinutes: assessmentProfile?.studyDurationMinutes ?? 60,
            focusTopics: dashboard.focus,
          },
          curriculum: {
            availableTopics: topics,
          },
          recentPerformance: {
            streakDays: dashboard.streak.days,
            confidencePercent: dashboard.confidence.percent,
            predictedGpa: dashboard.predictedGpa.value,
          },
        };
      });

      app.post('/api/sync/batch', student, async (request) => {
        const who = principalOf(request);
        await throttle(who.userId);
        const body = parse(
          z.object({
            focusMarks: z
              .array(
                z.object({
                  topicId: z.string().min(1).max(120),
                  done: z.boolean(),
                  markedAt: z.string().optional(),
                }),
              )
              .default([]),
          }),
          request.body,
        );

        const clock = clockFor(zoneOf(request.query));
        const day = localDay(clock.now, clock.timeZone);
        let processed = 0;

        for (const item of body.focusMarks) {
          const timestamp = item.markedAt ? new Date(item.markedAt) : clock.now;
          await deps.db.query(
            `INSERT INTO focus_marks (user_id, day, topic_id, done, marked_at) VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (user_id, day, topic_id) DO UPDATE SET done = EXCLUDED.done, marked_at = EXCLUDED.marked_at`,
            [who.userId, day, item.topicId, item.done, timestamp],
          );
          processed++;
        }

        return {
          ok: true,
          processed,
          syncedAt: clock.now.toISOString(),
        };
      });
    },
    registerWorker(registry) {
      registry.every('insights.purge', 6 * 60 * 60_000, async () => {
        await deps.db.query(`DELETE FROM focus_marks WHERE day < (now() - interval '14 days')::date`);
      });
    },
  };
}
