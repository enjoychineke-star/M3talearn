import { z } from 'zod';
import { CircuitBreaker } from '../../platform/ai/breaker.js';
import { TokenBudget, type Reservation } from '../../platform/ai/budget.js';
import { AiError } from '../../platform/ai/anthropic.js';
import type { AuthoringConfig, TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited, unavailable, validation } from '../../platform/errors.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { CurriculumApi, TopicInfo } from '../curriculum/index.js';
import type { BankQuestion, QuizzesApi } from '../quizzes/index.js';
import { checkDraft, draftSchema, numericSchema, promptKey, type DraftInput, type NumericCheck } from './checks.js';
import { UnavailableWriter, type QuestionWriter, type WriteRequest } from './writer.js';

export const PAGE_SIZE = 20;
const GENERATIONS_PER_HOUR = 10;
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 30_000;
const TOPIC_ID = z.string().regex(/^[a-z]+\.(jss[123]|ss[123])\.[a-z0-9-]+$/, 'Pick a topic from the curriculum.');

export const generateBody = z.object({
  topicId: TOPIC_ID,
  difficulty: z.union([z.literal(1), z.literal(2), z.literal(3), z.literal('mixed')]).default('mixed'),
  count: z.number().int().min(1).max(8).default(5),
});
export type GenerateBody = z.infer<typeof generateBody>;

export const draftBody = z.object({ topicId: TOPIC_ID }).and(draftSchema);

export const listQuery = z.object({
  status: z.enum(['pending', 'approved', 'rejected', 'withdrawn']).default('pending'),
  topicId: TOPIC_ID.optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
});

export const coverageQuery = z.object({
  subject: z.string().regex(/^[a-z-]{1,40}$/).optional(),
  level: z.enum(['jss1', 'jss2', 'jss3', 'ss1', 'ss2', 'ss3']).optional(),
});

export const reviewBody = z.object({
  decision: z.enum(['approve', 'reject']),
  note: z.string().trim().max(500).default(''),
  /** Fixes made by the reviewer before approving. Checked again like a new draft. */
  edits: z
    .object({
      difficulty: z.number().int().min(1).max(3),
      prompt: z.string(),
      options: z.array(z.string()),
      explanation: z.string(),
      numeric: numericSchema.nullable(),
    })
    .partial()
    .optional(),
});
export type ReviewBody = z.infer<typeof reviewBody>;

export const withdrawBody = z.object({ note: z.string().trim().max(500).default('') });

export const bankQuery = z.object({ topicId: TOPIC_ID });
export const bankBody = z.object({ topicId: TOPIC_ID, decision: z.enum(['confirm', 'withdraw']), note: z.string().trim().max(500).default('') });

/** A question M3taLearn started with. It is live; `checked` says whether a teacher has confirmed it. */
export interface StarterView extends BankQuestion {
  readonly checked: boolean;
}

export interface DraftView {
  readonly id: string;
  readonly topicId: string;
  readonly topic: string | null;
  readonly difficulty: 1 | 2 | 3;
  readonly prompt: string;
  /** The correct answer is first. */
  readonly options: readonly string[];
  readonly explanation: string;
  readonly numeric: NumericCheck | null;
  readonly check: { readonly status: 'passed' | 'unchecked' | 'failed'; readonly note: string };
  readonly source: 'ai' | 'teacher';
  readonly status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  readonly createdAt: string;
  readonly createdByYou: boolean;
  readonly reviewNote: string;
}

interface DraftRow {
  id: string;
  topic_id: string;
  difficulty: 1 | 2 | 3;
  prompt: string;
  options: string[];
  explanation: string;
  numeric_check: NumericCheck | null;
  check_status: 'passed' | 'unchecked' | 'failed';
  check_note: string;
  source: 'ai' | 'teacher';
  status: 'pending' | 'approved' | 'rejected' | 'withdrawn';
  created_by: string;
  created_at: Date;
  review_note: string;
  published_question_id: string | null;
}

export interface GenerateResult {
  readonly created: readonly DraftView[];
  /** Questions the writer produced that were dropped, with the reason. */
  readonly rejected: ReadonlyArray<{ readonly reason: string }>;
  readonly duplicates: number;
}

export interface CoverageRow {
  readonly topicId: string;
  readonly name: string;
  readonly subject: string;
  readonly level: string;
  /** Questions students can get now. */
  readonly questions: number;
  /** Drafts waiting for a decision. */
  readonly pending: number;
  /** Starter questions that no teacher has looked at yet. */
  readonly toCheck: number;
  /** True when there are enough questions for a student to take a quiz on this topic. */
  readonly quizReady: boolean;
}

export interface AuthoringDeps {
  readonly db: Db;
  readonly limiter: RateLimiter;
  readonly writer: QuestionWriter;
  readonly quizzes: Pick<QuizzesApi, 'publishQuestion' | 'retireQuestion' | 'questionIds' | 'bank'> & { readonly quizLength: number };
  readonly curriculum: Pick<CurriculumApi, 'find' | 'list'>;
  readonly config: AuthoringConfig;
  /** The AI provider's deadline and name, shared with the tutor. */
  readonly provider: Pick<TutorConfig, 'totalTimeoutMs' | 'model'>;
  readonly log: Logger;
  readonly now: () => Date;
  readonly breaker?: CircuitBreaker;
}

/** Questions approved here are published as "q-<draft id>". The rest came with M3taLearn. */
const isStarter = (questionId: string): boolean => !questionId.startsWith('q-');

const isUniqueViolation = (error: unknown): boolean => typeof error === 'object' && error !== null && Reflect.get(error, 'code') === '23505';

/**
 * Drafts quiz questions (written by AI or by a teacher), runs the checks code can do, and holds every question until a
 * teacher or admin approves it. Only approval puts a question in front of students.
 */
export class AuthoringService {
  private readonly budget: TokenBudget;
  private readonly breaker: CircuitBreaker;

  constructor(private readonly deps: AuthoringDeps) {
    this.budget = new TokenBudget(deps.db, { student: deps.config.userDailyTokens, global: deps.config.globalDailyTokens }, 'authoring_usage', 'question writer');
    this.breaker = deps.breaker ?? new CircuitBreaker(BREAKER_THRESHOLD, BREAKER_COOLDOWN_MS);
  }

  /** Asks the writer for questions and queues what survives the checks. */
  async generate(userId: string, input: GenerateBody, clientSignal: AbortSignal): Promise<GenerateResult> {
    const { db, limiter, writer, config, provider, log } = this.deps;
    if (writer instanceof UnavailableWriter) throw unavailable('Writing questions with AI is not switched on. You can still write a question yourself.', 60);
    const topic = await this.topicOrThrow(input.topicId);
    const gate = await limiter.hit(`authoring:generate:${userId}`, GENERATIONS_PER_HOUR, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    if (!this.breaker.allow()) throw unavailable('The question writer is having trouble right now. Try again in a minute.', this.breaker.retryAfterSec());

    const request: WriteRequest = {
      subject: topic.subjectName,
      level: topic.levelName,
      topic: topic.name,
      difficulty: input.difficulty,
      count: input.count,
      maxOutputTokens: config.maxOutputTokens,
    };
    let reservation: Reservation | null = null;
    let outcome: 'ok' | 'failed' | 'timeout' | 'client' = 'failed';
    let usage: { inputTokens: number; outputTokens: number } | null = null;
    let failure: unknown = null;
    let result: Awaited<ReturnType<QuestionWriter['write']>> | null = null;
    const startedAt = this.deps.now();
    const ctl = new AbortController();
    const onClient = (): void => ctl.abort('client');
    if (clientSignal.aborted) ctl.abort('client');
    else clientSignal.addEventListener('abort', onClient, { once: true });
    const timer = setTimeout(() => ctl.abort('timeout'), provider.totalTimeoutMs);
    try {
      if (writer.metered) {
        try {
          reservation = await this.budget.reserve(userId, writer.estimateInputTokens(request) + config.maxOutputTokens, startedAt);
        } catch (error) {
          this.breaker.release();
          throw error;
        }
      }
      const stopped = new Promise<'stopped'>((resolve) => {
        if (ctl.signal.aborted) resolve('stopped');
        else ctl.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
      });
      const pending = writer.write(request, ctl.signal);
      pending.catch(() => undefined); // a late failure after the deadline must not crash the process
      try {
        const step = await Promise.race([pending, stopped]);
        if (step === 'stopped') outcome = ctl.signal.reason === 'client' ? 'client' : 'timeout';
        else {
          result = step;
          usage = { inputTokens: step.inputTokens, outputTokens: step.outputTokens };
          outcome = 'ok';
        }
      } catch (error) {
        failure = error;
        outcome = ctl.signal.aborted && ctl.signal.reason === 'client' ? 'client' : 'failed';
      }
    } finally {
      clearTimeout(timer);
      clientSignal.removeEventListener('abort', onClient);
      ctl.abort('done');
      if (outcome === 'ok') this.breaker.success();
      else if (outcome === 'client') this.breaker.release();
      else this.breaker.failure();
      const tokens = this.cost(reservation, usage, outcome, failure);
      if (reservation) await this.budget.settle(reservation, tokens).catch((error: unknown) => log.error({ authoring: { message: error instanceof Error ? error.message : 'settle failed' } }, 'authoring budget could not be settled'));
      if (outcome !== 'ok') {
        await this.logRun(userId, input, 0, 0, 0, tokens, outcome);
        log.warn({ authoring: { outcome, reason: failure instanceof Error ? failure.message : String(ctl.signal.reason) } }, 'question writing failed');
      }
    }
    if (outcome !== 'ok' || !result) {
      if (outcome === 'client') throw conflict('Cancelled.');
      throw unavailable('The question writer did not answer. Try again in a moment.', 10);
    }

    const created: DraftView[] = [];
    const rejected: Array<{ reason: string }> = [];
    let duplicates = 0;
    for (const raw of result.questions.slice(0, input.count)) {
      const parsed = draftSchema.safeParse(raw);
      if (!parsed.success) {
        rejected.push({ reason: 'A question was not in the right format and was dropped.' });
        continue;
      }
      const draft: DraftInput = { ...parsed.data, difficulty: input.difficulty === 'mixed' ? parsed.data.difficulty : input.difficulty };
      const checked = checkDraft(draft);
      const row = await db.first<DraftRow>(
        `INSERT INTO question_drafts (topic_id, difficulty, prompt, options, explanation, numeric_check, check_status, check_note, source, status, prompt_key, created_by, created_at, review_note)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8, 'ai', $9, $10, $11, $12, $13)
         ON CONFLICT (topic_id, prompt_key) WHERE check_status <> 'failed' DO NOTHING
         RETURNING *`,
        [
          topic.id, draft.difficulty, draft.prompt, JSON.stringify(draft.options), draft.explanation, draft.numeric ? JSON.stringify(draft.numeric) : null,
          checked.ok ? checked.status : 'failed', checked.ok ? checked.note : checked.reason, checked.ok ? 'pending' : 'rejected',
          promptKey(draft.prompt), userId, startedAt, checked.ok ? '' : `Failed the automatic check: ${checked.reason}`,
        ],
      );
      if (!row) duplicates += 1;
      else if (!checked.ok) rejected.push({ reason: checked.reason });
      else created.push(this.view(row, topic, userId));
    }
    await this.logRun(userId, input, created.length, rejected.length, duplicates, this.cost(reservation, usage, 'ok', null), 'ok');
    return { created, rejected, duplicates };
  }

  /** A teacher or admin writes their own question. It goes through the same checks and the same queue. */
  async addDraft(userId: string, body: z.infer<typeof draftBody>): Promise<DraftView> {
    const topic = await this.topicOrThrow(body.topicId);
    const checked = checkDraft(body);
    if (!checked.ok) throw validation(checked.reason);
    try {
      const row = await this.deps.db.first<DraftRow>(
        `INSERT INTO question_drafts (topic_id, difficulty, prompt, options, explanation, numeric_check, check_status, check_note, source, prompt_key, created_by, created_at)
         VALUES ($1, $2, $3, $4::jsonb, $5, $6::jsonb, $7, $8, 'teacher', $9, $10, $11) RETURNING *`,
        [topic.id, body.difficulty, body.prompt, JSON.stringify(body.options), body.explanation, body.numeric ? JSON.stringify(body.numeric) : null, checked.status, checked.note, promptKey(body.prompt), userId, this.deps.now()],
      );
      if (!row) throw new Error('draft insert failed');
      return this.view(row, topic, userId);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('That question is already in the queue or the bank.');
      throw error;
    }
  }

  async list(userId: string, query: z.infer<typeof listQuery>): Promise<{ drafts: DraftView[]; page: number; pages: number; total: number }> {
    const where = 'status = $1 AND ($2::text IS NULL OR topic_id = $2)';
    const params = [query.status, query.topicId ?? null];
    const total = (await this.deps.db.first<{ n: number }>(`SELECT count(*)::int AS n FROM question_drafts WHERE ${where}`, params))?.n ?? 0;
    const rows = await this.deps.db.query<DraftRow>(
      `SELECT * FROM question_drafts WHERE ${where} ORDER BY created_at DESC, id LIMIT ${String(PAGE_SIZE)} OFFSET $3`,
      [...params, (query.page - 1) * PAGE_SIZE],
    );
    const topics = new Map<string, TopicInfo | null>();
    for (const id of new Set(rows.map((r) => r.topic_id))) topics.set(id, await this.deps.curriculum.find(id));
    return { drafts: rows.map((r) => this.view(r, topics.get(r.topic_id) ?? null, userId)), page: query.page, pages: Math.max(1, Math.ceil(total / PAGE_SIZE)), total };
  }

  /** Approves (publishing to the quiz bank) or rejects a pending draft. */
  async review(reviewerId: string, id: string, body: ReviewBody): Promise<DraftView> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('No such question.');
    const { db, quizzes, curriculum } = this.deps;
    try {
      return await db.tx(async (tx) => {
        const row = await tx.first<DraftRow>('SELECT * FROM question_drafts WHERE id = $1 FOR UPDATE', [id]);
        if (!row) throw notFound('No such question.');
        if (row.status !== 'pending') throw conflict('This question has already been decided.');
        const topic = await curriculum.find(row.topic_id);

        if (body.decision === 'reject') {
          const done = await tx.first<DraftRow>(`UPDATE question_drafts SET status = 'rejected', reviewed_by = $2, reviewed_at = $3, review_note = $4 WHERE id = $1 RETURNING *`, [id, reviewerId, this.deps.now(), body.note]);
          if (!done) throw new Error('review update failed');
          return this.view(done, topic, reviewerId);
        }

        if (!topic) throw conflict('That topic is no longer in the curriculum.');
        const merged = draftSchema.safeParse({
          difficulty: body.edits?.difficulty ?? row.difficulty,
          prompt: body.edits?.prompt ?? row.prompt,
          options: body.edits?.options ?? row.options,
          explanation: body.edits?.explanation ?? row.explanation,
          numeric: body.edits?.numeric !== undefined ? body.edits.numeric : row.numeric_check,
        });
        if (!merged.success) throw validation('Some of the details look wrong.', Object.fromEntries(merged.error.issues.map((i) => [i.path.join('.') || '_', i.message])));
        // Checked again whatever the draft said before: an edit can break a numeric answer.
        const checked = checkDraft(merged.data);
        if (!checked.ok) throw validation(checked.reason);

        // The question id comes from the draft, so approving twice (a crash between the two steps) adds it once.
        const questionId = `q-${row.id}`;
        await quizzes.publishQuestion({
          id: questionId,
          topicId: topic.id,
          topicName: `${topic.name} (${topic.levelName})`,
          subject: topic.subjectName,
          difficulty: merged.data.difficulty as 1 | 2 | 3,
          prompt: merged.data.prompt,
          options: [merged.data.options[0] ?? '', merged.data.options[1] ?? '', merged.data.options[2] ?? '', merged.data.options[3] ?? ''],
          explanation: merged.data.explanation,
        });
        const done = await tx.first<DraftRow>(
          `UPDATE question_drafts SET status = 'approved', reviewed_by = $2, reviewed_at = $3, review_note = $4, published_question_id = $5,
                  difficulty = $6, prompt = $7, options = $8::jsonb, explanation = $9, numeric_check = $10::jsonb, check_status = $11, check_note = $12, prompt_key = $13
            WHERE id = $1 RETURNING *`,
          [
            id, reviewerId, this.deps.now(), body.note, questionId, merged.data.difficulty, merged.data.prompt, JSON.stringify(merged.data.options), merged.data.explanation,
            merged.data.numeric ? JSON.stringify(merged.data.numeric) : null, checked.status, checked.note, promptKey(merged.data.prompt),
          ],
        );
        if (!done) throw new Error('review update failed');
        return this.view(done, topic, reviewerId);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('Another question in this topic already has that wording.');
      throw error;
    }
  }

  /** Takes an approved question back out of the quiz bank (it stays on record). */
  async withdraw(reviewerId: string, id: string, note: string): Promise<DraftView> {
    if (!z.string().uuid().safeParse(id).success) throw notFound('No such question.');
    return this.deps.db.tx(async (tx) => {
      const row = await tx.first<DraftRow>('SELECT * FROM question_drafts WHERE id = $1 FOR UPDATE', [id]);
      if (!row) throw notFound('No such question.');
      if (row.status !== 'approved' || !row.published_question_id) throw conflict('Only an approved question can be withdrawn.');
      await this.deps.quizzes.retireQuestion(row.published_question_id);
      const done = await tx.first<DraftRow>(`UPDATE question_drafts SET status = 'withdrawn', reviewed_by = $2, reviewed_at = $3, review_note = $4 WHERE id = $1 RETURNING *`, [id, reviewerId, this.deps.now(), note]);
      if (!done) throw new Error('withdraw update failed');
      return this.view(done, await this.deps.curriculum.find(done.topic_id), reviewerId);
    });
  }

  /** The live questions on a topic that did not come through the queue, for a teacher to check. */
  async starters(topicId: string): Promise<StarterView[]> {
    await this.topicOrThrow(topicId);
    const [bank, checked] = await Promise.all([this.deps.quizzes.bank(topicId), this.checkedIds()]);
    return bank.filter((q) => isStarter(q.id)).map((q) => ({ ...q, checked: checked.has(q.id) }));
  }

  /** Records that a teacher found a starter question right, or takes it out of the quizzes. */
  async decideStarter(reviewerId: string, id: string, body: z.infer<typeof bankBody>): Promise<{ ok: true }> {
    if (!(await this.starters(body.topicId)).some((q) => q.id === id)) throw notFound('No such question.');
    if (body.decision === 'withdraw') await this.deps.quizzes.retireQuestion(id);
    await this.deps.db.query(
      `INSERT INTO question_reviews (question_id, decision, note, reviewed_by, reviewed_at) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (question_id) DO UPDATE SET decision = EXCLUDED.decision, note = EXCLUDED.note, reviewed_by = EXCLUDED.reviewed_by, reviewed_at = EXCLUDED.reviewed_at`,
      [id, body.decision, body.note, reviewerId, this.deps.now()],
    );
    return { ok: true };
  }

  /** For each curriculum topic: how many questions students can get, and how many drafts are waiting. */
  async coverage(query: z.infer<typeof coverageQuery>): Promise<CoverageRow[]> {
    const view = await this.deps.curriculum.list({ ...(query.subject ? { subject: query.subject } : {}), ...(query.level ? { level: query.level } : {}) });
    const rows = view.subjects.flatMap((s) => s.levels.flatMap((l) => l.topics.map((t) => ({ topicId: t.id, name: t.name, subject: s.name, level: l.name }))));
    const ids = rows.map((r) => r.topicId);
    const [live, checked, pending] = await Promise.all([
      this.deps.quizzes.questionIds(ids),
      this.checkedIds(),
      this.deps.db.query<{ topic_id: string; n: number }>(`SELECT topic_id, count(*)::int AS n FROM question_drafts WHERE status = 'pending' AND topic_id = ANY($1::text[]) GROUP BY topic_id`, [ids]),
    ]);
    const waiting = new Map(pending.map((p) => [p.topic_id, p.n]));
    return rows.map((r) => {
      const questionIds = live.get(r.topicId) ?? [];
      const questions = questionIds.length;
      return { ...r, questions, pending: waiting.get(r.topicId) ?? 0, toCheck: questionIds.filter((id) => isStarter(id) && !checked.has(id)).length, quizReady: questions >= this.deps.quizzes.quizLength };
    });
  }

  /** Old runs are not needed after a year; budgets are cleaned with them. */
  async purge(): Promise<void> {
    const now = this.deps.now();
    await this.deps.db.query(`DELETE FROM authoring_runs WHERE created_at < $1::timestamptz - interval '365 days'`, [now]);
    await this.budget.purge(now);
  }

  /* ------------------------------------------------------------------ internals */

  private async checkedIds(): Promise<Set<string>> {
    return new Set((await this.deps.db.query<{ question_id: string }>('SELECT question_id FROM question_reviews')).map((r) => r.question_id));
  }

  private async topicOrThrow(topicId: string): Promise<TopicInfo> {
    const topic = await this.deps.curriculum.find(topicId);
    if (!topic) throw notFound('That topic is not in the curriculum.');
    return topic;
  }

  /** Tokens to charge: the real figure when the writer reported one; a cautious guess if it ran but did not say; nothing if it never started. */
  private cost(reservation: Reservation | null, usage: { inputTokens: number; outputTokens: number } | null, outcome: string, failure: unknown): number {
    if (!reservation) return 0;
    if (usage) return usage.inputTokens + usage.outputTokens;
    if (outcome === 'failed' && failure instanceof AiError && !failure.started) return 0;
    return reservation.tokens;
  }

  private async logRun(userId: string, input: GenerateBody, created: number, rejected: number, duplicates: number, tokens: number, outcome: string): Promise<void> {
    await this.deps.db
      .query(`INSERT INTO authoring_runs (user_id, topic_id, requested, created, rejected, duplicates, tokens, model, outcome, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`, [
        userId, input.topicId, input.count, created, rejected, duplicates, tokens, `${this.deps.writer.name}:${this.deps.provider.model}`, outcome, this.deps.now(),
      ])
      .catch((error: unknown) => this.deps.log.error({ authoring: { message: error instanceof Error ? error.message : 'log failed' } }, 'could not record the run'));
  }

  private view(row: DraftRow, topic: TopicInfo | null, viewerId: string): DraftView {
    return {
      id: row.id,
      topicId: row.topic_id,
      topic: topic ? `${topic.subjectName} · ${topic.levelName} · ${topic.name}` : null,
      difficulty: row.difficulty,
      prompt: row.prompt,
      options: row.options,
      explanation: row.explanation,
      numeric: row.numeric_check,
      check: { status: row.check_status, note: row.check_note },
      source: row.source,
      status: row.status,
      createdAt: row.created_at.toISOString(),
      createdByYou: row.created_by === viewerId,
      reviewNote: row.review_note,
    };
  }
}
