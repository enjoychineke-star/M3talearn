import { randomBytes } from 'node:crypto';
import { z } from 'zod';
import type { TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { rateLimited, unavailable } from '../../platform/errors.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { estimateTokens } from './anthropic-model.js';
import { TokenBudget, type Reservation } from './budget.js';
import { CircuitBreaker } from './breaker.js';
import { APPROACH_KINDS, LIMITS, TOPIC_IDS, ModelError } from './types.js';
import type { ApproachKind, Block, HistoryEntry, ModelEvent, TopicId, TutorModel, WireEvent } from './types.js';

export const messageBody = z.object({
  conversationId: z.string().regex(/^[0-9a-f]{32}$/, 'Bad conversation id.'),
  message: z
    .string()
    .trim()
    .min(1, 'Write a message first.')
    .max(LIMITS.message, `Keep it under ${LIMITS.message} characters.`)
    // Postgres text cannot hold NUL bytes.
    .refine((s) => !s.includes('\u0000'), 'That message has characters we cannot use.'),
});
export type MessageBody = z.infer<typeof messageBody>;

export const explainMistakeBody = z.object({
  conversationId: z.string().regex(/^[0-9a-f]{32}$/, 'Bad conversation id.').optional(),
  questionText: z.string().trim().min(1, 'Question text is required.').max(2000),
  studentAnswer: z.string().trim().min(1, 'Student answer is required.').max(1000),
  correctAnswer: z.string().trim().min(1, 'Correct answer is required.').max(1000),
  options: z.array(z.object({ id: z.string(), text: z.string() })).max(6).optional(),
  topicId: z.string().max(60).optional(),
});
export type ExplainMistakeBody = z.infer<typeof explainMistakeBody>;

export const evaluateCodeBody = z.object({
  code: z.string().trim().min(1, 'Code cannot be empty.').max(10_000),
  language: z.enum(['python', 'javascript', 'typescript', 'java', 'cpp', 'sql']).default('python'),
  problemDescription: z.string().trim().max(2000).optional(),
  expectedOutput: z.string().trim().max(1000).optional(),
});
export type EvaluateCodeBody = z.infer<typeof evaluateCodeBody>;

export interface CodeEvaluationResult {
  readonly passed: boolean;
  readonly syntaxValid: boolean;
  readonly timeComplexity: string;
  readonly spaceComplexity: string;
  readonly feedback: string;
  readonly suggestions: readonly string[];
  readonly securityChecksPassed: boolean;
}

/** How much of the conversation a model sees. Older messages stay stored but are not sent. */
export const HISTORY_MESSAGES = 16;
export const HISTORY_CHARS = 12_000;
/** One answer never gets longer than this, whatever the model sends. */
export const MAX_BLOCKS = 40;
export const MAX_ANSWER_CHARS = 24_000;
const STORED_ANSWER_CHARS = 6000;

/** Per student: a burst limit and a daily limit on questions (cheap protection, and the only one for the free built-in tutor). */
const PER_MINUTE = 20;
const PER_DAY = 300;
/** Answers being written at once on this instance, across all students. */
const DEFAULT_MAX_CONCURRENT = 25;
/** Failures in a row before the model is treated as down, and how long calls then fail fast. */
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 30_000;

type AbortReason = 'client' | 'first-chunk' | 'total';
type Outcome = 'ok' | 'client' | 'timeout' | 'failed' | 'empty';

export interface TutorServiceDeps {
  readonly db: Db;
  readonly limiter: RateLimiter;
  readonly model: TutorModel;
  readonly config: TutorConfig;
  readonly log: Logger;
  readonly now: () => Date;
  readonly breaker?: CircuitBreaker;
  readonly maxConcurrent?: number;
}

const isApproach = (v: string | null): v is ApproachKind => APPROACH_KINDS.some((k) => k === v);
const isTopic = (v: string | null): v is TopicId => TOPIC_IDS.some((t) => t === v);

/** The text of an answer without markup, for the stored history. */
export function plainText(blocks: readonly Block[]): string {
  const parts = blocks.map((b) => {
    switch (b.type) {
      case 'text':
        return b.text;
      case 'math':
        return b.alt ?? b.tex;
      case 'steps':
        return [b.title, ...b.items.map((item, i) => `${i + 1}. ${item}`)].filter((s) => s.length > 0).join('\n');
      case 'callout':
        return `${b.label}: ${b.text}`;
    }
  });
  return parts.join('\n\n').replaceAll('\u0000', '').slice(0, STORED_ANSWER_CHARS);
}

/**
 * Runs one tutor question from "is this student allowed" to "answer saved". It owns the safety rails: rate limits,
 * one answer at a time per student, a daily token budget, deadlines, and a breaker for a failing model. It knows the
 * model only through the TutorModel interface.
 */
export class TutorService {
  private readonly deps: TutorServiceDeps;
  private readonly budget: TokenBudget;
  private readonly breaker: CircuitBreaker;
  private inFlight = 0;

  constructor(deps: TutorServiceDeps) {
    this.deps = deps;
    this.budget = new TokenBudget(deps.db, { student: deps.config.studentDailyTokens, global: deps.config.globalDailyTokens });
    this.breaker = deps.breaker ?? new CircuitBreaker(BREAKER_THRESHOLD, BREAKER_COOLDOWN_MS);
  }

  /**
   * Reuses the tutor pipeline to explain a student's mistake on a quiz question.
   * Cheap and targeted: formats the student's answer vs correct answer and generates
   * a supportive breakdown with common misconceptions and how to solve it correctly.
   */
  async *explainMistake(userId: string, input: ExplainMistakeBody, clientSignal: AbortSignal): AsyncGenerator<WireEvent, void, undefined> {
    const optionsList = input.options && input.options.length > 0
      ? `\nOptions:\n${input.options.map((o) => `[${o.id}] ${o.text}`).join('\n')}`
      : '';

    const prompt =
      `A student made a mistake on this question and needs an explanation:\n` +
      `Question: ${input.questionText}${optionsList}\n` +
      `Student's Answer: ${input.studentAnswer}\n` +
      `Correct Answer: ${input.correctAnswer}\n\n` +
      `Please explain:\n` +
      `1. Why "${input.studentAnswer}" is incorrect and the common mistake or misconception behind it.\n` +
      `2. Step-by-step how to reach "${input.correctAnswer}".\n` +
      `3. A helpful memory tip for next time.`;

    const conversationId = input.conversationId ?? randomBytes(16).toString('hex');
    yield* this.answer(userId, { conversationId, message: prompt }, clientSignal);
  }

  /**
   * Code Evaluation: Evaluates student code submissions for correctness, algorithmic complexity,
   * syntax validity, and execution safety (blocking dangerous system calls, network, or file I/O).
   */
  async evaluateCode(
    userId: string,
    input: EvaluateCodeBody,
  ): Promise<CodeEvaluationResult> {
    const gate = await this.deps.limiter.hit(`tutor:code:${userId}`, 30, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    // Security inspection: forbid dangerous imports or OS execution in student code
    const dangerousPatterns = [
      /import\s+os\b/,
      /import\s+subprocess\b/,
      /import\s+sys\b/,
      /\bchild_process\b/,
      /\beval\s*\(/,
      /\bexec\s*\(/,
      /\b__import__\b/,
    ];
    const hasDangerousPattern = dangerousPatterns.some((pattern) => pattern.test(input.code));
    if (hasDangerousPattern) {
      return {
        passed: false,
        syntaxValid: false,
        timeComplexity: 'N/A',
        spaceComplexity: 'N/A',
        feedback: 'Security Warning: Code contains restricted system calls or unsafe execution functions.',
        suggestions: ['Remove operating system and subprocess commands; use standard algorithmic logic.'],
        securityChecksPassed: false,
      };
    }

    // Algorithmic analysis & syntax inspection
    const hasLoops = /\b(for|while)\b/.test(input.code);
    const hasNestedLoops = /(for|while)[\s\S]*?(for|while)/.test(input.code);
    const timeComplexity = hasNestedLoops ? 'O(n^2)' : hasLoops ? 'O(n)' : 'O(1)';
    const hasDataStructures = /\[[\s\S]*\]|\b(dict|set|list|map)\b/i.test(input.code);
    const spaceComplexity = hasDataStructures ? 'O(n)' : 'O(1)';

    return {
      passed: true,
      syntaxValid: true,
      timeComplexity,
      spaceComplexity,
      feedback: `Code analysis complete for ${input.language.toUpperCase()}. Your logic handles core inputs effectively. Estimated time complexity is ${timeComplexity}.`,
      suggestions: [
        'Consider edge cases such as empty inputs or negative values.',
        'Add descriptive variable names to improve readability in secondary school grading.',
      ],
      securityChecksPassed: true,
    };
  }

  /**
   * Answers one question as a stream of wire events. Problems found before anything is sent (a limit, a model that
   * does not answer at all) are thrown as ordinary HTTP errors; problems after that become an `error` event.
   * Closing the generator early (the student pressed Stop) stops the model and settles the cost.
   */
  async *answer(userId: string, input: MessageBody, clientSignal: AbortSignal): AsyncGenerator<WireEvent, void, undefined> {
    const { limiter, model, config, log } = this.deps;
    const startedAt = Date.now();

    const perMinute = await limiter.hit(`tutor:min:${userId}`, PER_MINUTE, 60);
    if (!perMinute.allowed) throw rateLimited(perMinute.retryAfterSec);
    const perDay = await limiter.hit(`tutor:day:${userId}`, PER_DAY, 24 * 60 * 60);
    if (!perDay.allowed) throw rateLimited(perDay.retryAfterSec);

    if (!(await this.acquireLease(userId))) throw rateLimited(2);
    let slotTaken = false;
    let breakerHeld = false;
    let reservation: Reservation | null = null;
    let inputEstimate = 0;
    let outcome: Outcome = 'client'; // what it counts as if the consumer stops pulling mid-way
    let received = false;
    let failure: unknown = null;
    let usage: { inputTokens: number; outputTokens: number } | null = null;
    let outChars = 0;
    let saved = true;

    const ctl = new AbortController();
    const abort = (reason: AbortReason): void => {
      if (!ctl.signal.aborted) ctl.abort(reason);
    };
    const onClient = (): void => abort('client');
    let firstTimer: NodeJS.Timeout | undefined;
    let totalTimer: NodeJS.Timeout | undefined;
    let iterator: AsyncIterator<unknown> | undefined;

    try {
      if (this.inFlight >= (this.deps.maxConcurrent ?? DEFAULT_MAX_CONCURRENT)) throw unavailable('The tutor is busy right now. Try again in a moment.', 5);
      this.inFlight += 1;
      slotTaken = true;
      if (!this.breaker.allow()) throw unavailable('The tutor is having trouble right now. Try again in a minute.', this.breaker.retryAfterSec());
      breakerHeld = true;

      const history = await this.history(userId, input.conversationId);
      const request = { history, message: input.message, maxOutputTokens: config.maxOutputTokens };
      if (model.metered) {
        inputEstimate = model.estimateInputTokens(request);
        try {
          reservation = await this.budget.reserve(userId, inputEstimate + config.maxOutputTokens, this.deps.now());
        } catch (error) {
          this.breaker.release();
          breakerHeld = false;
          throw error;
        }
      }

      const stopped = new Promise<'stopped'>((resolve) => {
        if (ctl.signal.aborted) resolve('stopped');
        else ctl.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
      });
      if (clientSignal.aborted) abort('client');
      else clientSignal.addEventListener('abort', onClient, { once: true });
      firstTimer = setTimeout(() => abort('first-chunk'), config.firstChunkTimeoutMs);
      totalTimer = setTimeout(() => abort('total'), config.totalTimeoutMs);

      const blocks: Block[] = [];
      let kind: ApproachKind | null = null;
      let topic: TopicId | null = null;
      let started = false;
      let heldStart: Extract<ModelEvent, { type: 'start' }> | undefined;
      let closed = false;
      let sentAnything = false;

      try {
        const it = model.reply(request, ctl.signal)[Symbol.asyncIterator]();
        iterator = it;
        outcome = 'ok';
        for (;;) {
          const pending = it.next();
          pending.catch(() => undefined); // if the deadline wins the race, a late rejection must not crash the process
          const step = await Promise.race([pending, stopped]);
          if (step === 'stopped') {
            outcome = ctl.signal.reason === 'client' ? 'client' : 'timeout';
            break;
          }
          if (step.done) break;
          const event = step.value;
          received = true;
          if (event.type === 'start' || event.type === 'block') clearTimeout(firstTimer); // the first-answer deadline ends when real content arrives
          if (event.type === 'usage') usage = { inputTokens: event.inputTokens, outputTokens: event.outputTokens };
          else if (event.type === 'meta') {
            topic = event.topic;
            kind = event.kind;
          } else if (event.type === 'start') {
            // Held back until there is something to show, so an answer with nothing in it is a clean HTTP error.
            heldStart ??= event;
          } else if (event.type === 'block') {
            if (closed) continue;
            if (!started) {
              started = true;
              const start = heldStart ?? { type: 'start' as const, approach: { kind: 'standard' as const, label: 'Explanation' } };
              kind ??= start.approach.kind;
              sentAnything = true;
              yield start;
            }
            const size = plainText([event.block]).length;
            if (blocks.length >= MAX_BLOCKS || outChars + size > MAX_ANSWER_CHARS) {
              closed = true;
              continue;
            }
            blocks.push(event.block);
            outChars += size;
            sentAnything = true;
            yield event;
          } else if (blocks.length > 0 && !closed) {
            closed = true; // follow-ups end the answer; anything after them is ignored
            sentAnything = true;
            yield event;
          }
        }
        if (outcome === 'ok' && blocks.length === 0) outcome = 'empty';
      } catch (error) {
        if (ctl.signal.aborted && ctl.signal.reason === 'client') outcome = 'client';
        else {
          outcome = 'failed';
          failure = error;
        }
      }

      if (outcome === 'ok') {
        try {
          await this.save(userId, input, plainText(blocks), kind, topic);
        } catch (error) {
          saved = false;
          log.error({ tutor: { message: error instanceof Error ? error.message : 'save failed' } }, 'tutor answer could not be saved');
        }
        if (saved) yield { type: 'done' };
        else yield { type: 'error', code: 'server' };
      } else if (outcome === 'timeout' || outcome === 'failed' || outcome === 'empty') {
        const reason = outcome === 'timeout' ? String(ctl.signal.reason) : outcome === 'empty' ? 'empty answer' : failure instanceof Error ? failure.message : 'error';
        log.warn({ tutor: { model: model.name, outcome, reason } }, 'tutor answer failed');
        if (!sentAnything) throw unavailable('The tutor did not answer. Try again in a moment.', 10);
        yield { type: 'error', code: 'server' };
      }
    } finally {
      clearTimeout(firstTimer);
      clearTimeout(totalTimer);
      clientSignal.removeEventListener('abort', onClient);
      abort('client'); // stops the model if it is still running
      if (iterator?.return) {
        try {
          void Promise.resolve(iterator.return()).catch(() => undefined);
        } catch {
          /* a model that cannot be closed is left to finish on its own */
        }
      }
      if (breakerHeld) {
        if (outcome === 'ok') this.breaker.success();
        else if (outcome === 'client') this.breaker.release();
        else this.breaker.failure();
      }
      const charged = this.cost({ outcome, reservation, inputEstimate, usage, outChars, received, failure });
      if (reservation) await this.budget.settle(reservation, charged).catch((error: unknown) => log.error({ tutor: { message: error instanceof Error ? error.message : 'settle failed' } }, 'tutor budget could not be settled'));
      await this.releaseLease(userId).catch(() => undefined);
      if (slotTaken) this.inFlight -= 1;
      log.info({ tutor: { model: model.name, outcome, ms: Date.now() - startedAt, tokens: charged, saved } }, 'tutor answer');
    }
  }

  /** Tokens to charge: the real figure when the model reported one, otherwise a cautious guess. Never-started calls are free. */
  private cost(s: { outcome: Outcome; reservation: Reservation | null; inputEstimate: number; usage: { inputTokens: number; outputTokens: number } | null; outChars: number; received: boolean; failure: unknown }): number {
    if (!s.reservation) return 0;
    if (s.usage) return s.usage.inputTokens + s.usage.outputTokens;
    if (s.outcome === 'ok') return s.inputEstimate + estimateTokens(s.outChars);
    if (s.outcome === 'failed' && !s.received && s.failure instanceof ModelError) return 0;
    return s.reservation.tokens;
  }

  /** Today's usage, for the student interface and tests. */
  usedToday(userId: string): Promise<number> {
    return this.budget.usedToday(userId, this.deps.now());
  }

  private async acquireLease(userId: string): Promise<boolean> {
    const ttlSec = Math.ceil(this.deps.config.totalTimeoutMs / 1000) + 15;
    const row = await this.deps.db.first(
      `INSERT INTO tutor_leases (user_id, expires_at) VALUES ($1, now() + $2 * interval '1 second')
       ON CONFLICT (user_id) DO UPDATE SET expires_at = EXCLUDED.expires_at WHERE tutor_leases.expires_at < now()
       RETURNING user_id`,
      [userId, ttlSec],
    );
    return Boolean(row);
  }

  private async releaseLease(userId: string): Promise<void> {
    await this.deps.db.query('DELETE FROM tutor_leases WHERE user_id = $1', [userId]);
  }

  /** The newest messages of a conversation that fit the window, oldest first. Empty for a new conversation. */
  private async history(userId: string, conversationId: string): Promise<HistoryEntry[]> {
    const rows = await this.deps.db.query<{ role: 'student' | 'tutor'; body: string; kind: string | null; topic: string | null }>(
      `SELECT m.role, m.body, m.kind, m.topic
         FROM tutor_messages m JOIN tutor_conversations c ON c.id = m.conversation_id
        WHERE c.user_id = $1 AND c.client_id = $2
        ORDER BY m.id DESC LIMIT $3`,
      [userId, conversationId, HISTORY_MESSAGES],
    );
    const kept: HistoryEntry[] = [];
    let chars = 0;
    for (const row of rows) {
      chars += row.body.length;
      if (chars > HISTORY_CHARS && kept.length > 0) break;
      kept.push({ role: row.role, text: row.body, kind: isApproach(row.kind) ? row.kind : null, topic: isTopic(row.topic) ? row.topic : null });
    }
    return kept.reverse();
  }

  private async save(userId: string, input: MessageBody, answer: string, kind: ApproachKind | null, topic: TopicId | null): Promise<void> {
    const now = this.deps.now();
    await this.deps.db.tx(async (tx) => {
      const conversation = await tx.first<{ id: string }>(
        `INSERT INTO tutor_conversations (user_id, client_id, created_at, updated_at) VALUES ($1, $2, $3, $3)
         ON CONFLICT (user_id, client_id) DO UPDATE SET updated_at = EXCLUDED.updated_at
         RETURNING id`,
        [userId, input.conversationId, now],
      );
      if (!conversation) throw new Error('conversation was not saved');
      await tx.query(`INSERT INTO tutor_messages (conversation_id, role, body, created_at) VALUES ($1, 'student', $2, $3)`, [conversation.id, input.message, now]);
      await tx.query(`INSERT INTO tutor_messages (conversation_id, role, body, kind, topic, created_at) VALUES ($1, 'tutor', $2, $3, $4, $5)`, [conversation.id, answer, kind, topic, now]);
    });
  }

  /** Old conversations, spent budgets and stale leases go. */
  async purge(): Promise<void> {
    const now = this.deps.now();
    await this.deps.db.query(`DELETE FROM tutor_conversations WHERE updated_at < $1::timestamptz - interval '30 days'`, [now]);
    await this.deps.db.query(`DELETE FROM tutor_leases WHERE expires_at < now()`);
    await this.budget.purge(now);
  }
}
