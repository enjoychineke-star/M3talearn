import { z } from 'zod';
import { addDays, localDay, mondayOf } from '../../platform/calendar.js';
import { UUID_RE } from '../../platform/crypto.js';
import type { Db } from '../../platform/db.js';
import { notFound, rateLimited } from '../../platform/errors.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { GuidanceApi } from '../guidance/index.js';
import { STARTING_SUBJECT_SCORE, studyTopics, type QuizzesApi } from '../quizzes/index.js';
import { DAY_NAMES, generatePlan, toMinutes, type Constraints, type Task } from './generator.js';

export const constraintsBody = z.object({
  days: z.array(z.number().int().min(1).max(7)).min(1).max(7),
  // The planner starts sessions between 05:00 and 21:59.
  startTime: z.string().regex(/^(0[5-9]|1\d|2[01]):[0-5]\d$/, 'Pick a start time between 05:00 and 21:59.'),
  sessionMinutes: z.union([z.literal(45), z.literal(60), z.literal(90)]),
});
export const generateBody = z.object({
  constraints: constraintsBody,
  variation: z.number().int().min(0).max(1_000_000),
});
export const doneBody = z.object({ done: z.boolean() });

/** A planned session, as other modules see it. */
export interface PlannedSession {
  readonly id: string;
  readonly topicId: string;
  readonly topic: string;
  readonly subject: string;
  readonly minutes: number;
  readonly done: boolean;
  readonly priority: 'high' | 'normal';
}

export interface PlanOut {
  id: string;
  weekStart: string;
  generatedAt: string;
  summary: string;
  reasons: string[];
  constraints: Constraints;
  days: Array<{
    date: string;
    label: string;
    sessions: Array<{ id: string; start: string; end: string; topicId: string; topic: string; subject: string; priority: 'high' | 'normal'; tasks: Task[]; done: boolean }>;
  }>;
}

interface PlanRow {
  id: string;
  week_start: string;
  generated_at: Date;
  summary: string;
  reasons: string[];
  constraints: Constraints;
}

interface SessionRow {
  id: string;
  plan_id: string;
  day: string;
  start_time: string;
  end_time: string;
  topic_id: string;
  topic: string;
  subject: string;
  priority: 'high' | 'normal';
  tasks: Task[];
  minutes: number;
  done: boolean;
  done_at: Date | null;
}

const DAY = `to_char(day, 'YYYY-MM-DD')`;
const SESSION_COLUMNS = `id, plan_id, ${DAY} AS day, start_time, end_time, topic_id, topic, subject, priority, tasks, minutes, done, done_at`;

export class PlannerService {
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
    private readonly quizzes: QuizzesApi,
    private readonly now: () => Date,
    private readonly guidance: GuidanceApi,
  ) {}

  /** A script cannot hammer the planner: 120 calls a minute, and 20 new plans an hour, per student. */
  private async throttle(userId: string, bucket: 'use' | 'generate'): Promise<void> {
    const gate = bucket === 'generate' ? await this.limiter.hit(`planner:gen:${userId}`, 20, 3600) : await this.limiter.hit(`planner:${userId}`, 120, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }

  /** The plan to show: the most recently made one for this week or later. Null when there is none. */
  async current(userId: string, timeZone: string): Promise<PlanOut | null> {
    await this.throttle(userId, 'use');
    const thisMonday = mondayOf(localDay(this.now(), timeZone));
    const plan = await this.db.first<PlanRow>(
      `SELECT id, to_char(week_start, 'YYYY-MM-DD') AS week_start, generated_at, summary, reasons, constraints
         FROM study_plans WHERE user_id = $1 AND week_start >= $2 ORDER BY generated_at DESC LIMIT 1`,
      [userId, thisMonday],
    );
    return plan ? this.assemble(this.db, plan) : null;
  }

  async generate(userId: string, timeZone: string, input: z.infer<typeof generateBody>, level: Level | null = null): Promise<PlanOut> {
    await this.throttle(userId, 'generate');
    const now = this.now();
    const [history, taken] = await Promise.all([this.quizzes.history(userId, now, level), this.guidance.subjectsFor(userId, level)]);
    const topics = studyTopics({ ...history, topics: history.topics.filter((t) => !taken || taken.has(t.subject)) }, level);
    const today = localDay(now, timeZone);
    const constraints: Constraints = { days: [...new Set(input.constraints.days)].sort((a, b) => a - b), startTime: input.constraints.startTime, sessionMinutes: input.constraints.sessionMinutes };

    return this.db.tx(async (tx) => {
      // Sessions the student has already had stay in the week (so past study time is not lost), and nothing new is
      // put on a day that already has one.
      const thisMonday = mondayOf(today);
      const kept = await tx.query<SessionRow>(
        `SELECT ${SESSION_COLUMNS} FROM plan_sessions
          WHERE user_id = $1 AND plan_id IN (SELECT id FROM study_plans WHERE user_id = $1 AND week_start = $2)
            AND (day < $3 OR (day = $3 AND done))`,
        [userId, thisMonday, today],
      );
      const generated = generatePlan({
        constraints,
        variation: input.variation,
        now,
        timeZone,
        topics,
        subjectScores: history.subjectScores,
        defaultScore: STARTING_SUBJECT_SCORE,
        topicAnswers: history.answers,
        occupiedDays: kept.map((k) => k.day),
      });
      // If the plan rolled to next week, nothing from this week is kept in it.
      const keep = generated.weekStart === thisMonday ? kept : [];

      await tx.query('DELETE FROM study_plans WHERE user_id = $1 AND week_start = $2', [userId, generated.weekStart]);
      const made = await tx.first<{ id: string }>(
        `INSERT INTO study_plans (user_id, week_start, generated_at, summary, reasons, constraints, variation)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [userId, generated.weekStart, now, generated.summary, JSON.stringify(generated.reasons), JSON.stringify(constraints), input.variation],
      );
      if (!made) throw new Error('plan insert failed');
      for (const day of generated.days) {
        for (const s of day.sessions) {
          await tx.query(
            `INSERT INTO plan_sessions (plan_id, user_id, day, start_time, end_time, topic_id, topic, subject, priority, tasks, minutes)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [made.id, userId, day.date, s.start, s.end, s.topic.id, s.topic.name, s.topic.subject, s.priority, JSON.stringify(s.tasks), s.minutes],
          );
        }
      }
      // The old plan's rows went with it; put the kept ones back (same ids, so open pages can still tick them).
      for (const k of keep) {
        await tx.query(
          `INSERT INTO plan_sessions (id, plan_id, user_id, day, start_time, end_time, topic_id, topic, subject, priority, tasks, minutes, done, done_at)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [k.id, made.id, userId, k.day, k.start_time, k.end_time, k.topic_id, k.topic, k.subject, k.priority, JSON.stringify(k.tasks), k.minutes, k.done, k.done_at],
        );
      }
      const plan = await tx.first<PlanRow>(
        `SELECT id, to_char(week_start, 'YYYY-MM-DD') AS week_start, generated_at, summary, reasons, constraints FROM study_plans WHERE id = $1`,
        [made.id],
      );
      if (!plan) throw new Error('plan read failed');
      return this.assemble(tx, plan);
    });
  }

  /** Ticks or un-ticks a session. Someone else's session, or a made-up id, is "not found". */
  async setDone(userId: string, sessionId: string, done: boolean): Promise<void> {
    await this.throttle(userId, 'use');
    if (!UUID_RE.test(sessionId)) throw notFound('That session does not exist.');
    const row = await this.db.first<{ id: string }>(
      'UPDATE plan_sessions SET done = $3, done_at = $4 WHERE id = $1 AND user_id = $2 RETURNING id',
      [sessionId, userId, done, done ? this.now() : null],
    );
    if (!row) throw notFound('That session does not exist.');
  }

  /* -------------------------------------------------- for other modules */

  async sessionsOn(userId: string, day: string): Promise<PlannedSession[]> {
    const rows = await this.db.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM plan_sessions WHERE user_id = $1 AND day = $2 ORDER BY start_time, id LIMIT 3`, [userId, day]);
    return rows.map((r) => ({ id: r.id, topicId: r.topic_id, topic: r.topic, subject: r.subject, minutes: r.minutes, done: r.done, priority: r.priority }));
  }

  /** Planned minutes of ticked sessions, per day, from `from` to `to` inclusive. */
  async doneMinutes(userId: string, from: string, to: string): Promise<Map<string, number>> {
    const rows = await this.db.query<{ day: string; minutes: number }>(
      `SELECT ${DAY} AS day, sum(minutes) AS minutes FROM plan_sessions WHERE user_id = $1 AND done AND day BETWEEN $2 AND $3 GROUP BY day`,
      [userId, from, to],
    );
    return new Map(rows.map((r) => [r.day, r.minutes]));
  }

  /** Same as setDone, for the dashboard's focus list: returns false instead of throwing when it is not theirs. */
  async tick(userId: string, sessionId: string, done: boolean): Promise<boolean> {
    if (!UUID_RE.test(sessionId)) return false;
    const row = await this.db.first<{ id: string }>(
      'UPDATE plan_sessions SET done = $3, done_at = $4 WHERE id = $1 AND user_id = $2 RETURNING id',
      [sessionId, userId, done, done ? this.now() : null],
    );
    return Boolean(row);
  }

  async purge(): Promise<void> {
    await this.db.query(`DELETE FROM study_plans WHERE week_start < (now() - interval '420 days')::date`);
  }

  /* -------------------------------------------------- internals */

  private async assemble(db: Db, plan: PlanRow): Promise<PlanOut> {
    const sessions = await db.query<SessionRow>(`SELECT ${SESSION_COLUMNS} FROM plan_sessions WHERE plan_id = $1 ORDER BY start_time, id`, [plan.id]);
    const days = DAY_NAMES.map((label, i) => {
      const date = addDays(plan.week_start, i);
      return {
        date,
        label,
        sessions: sessions
          .filter((s) => s.day === date)
          .sort((a, b) => toMinutes(a.start_time) - toMinutes(b.start_time))
          .map((s) => ({ id: s.id, start: s.start_time, end: s.end_time, topicId: s.topic_id, topic: s.topic, subject: s.subject, priority: s.priority, tasks: s.tasks, done: s.done })),
      };
    });
    return { id: plan.id, weekStart: plan.week_start, generatedAt: plan.generated_at.toISOString(), summary: plan.summary, reasons: plan.reasons, constraints: plan.constraints, days };
  }
}
