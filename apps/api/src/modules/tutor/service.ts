import { z } from 'zod';
import type { TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { notFound, rateLimited, unavailable, validation } from '../../platform/errors.js';
import type { Logger } from '../../platform/logger.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import { CircuitBreaker } from '../../platform/ai/breaker.js';
import { TokenBudget, type Reservation } from '../../platform/ai/budget.js';
import { estimateTokens } from '../../platform/ai/tokens.js';
import { LEVEL_NAMES } from '../../platform/levels.js';
import { curriculumTopicId, type QuizzesApi } from '../quizzes/index.js';
import { CARE, careFollowUps, needsCare } from './care.js';
import type { TopicLibrary } from './library.js';
import { photoSchema } from './photo.js';
import { APPROACH_KINDS, LIMITS, ModelError, RequestRefused } from './types.js';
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
  /** Set when the student asks about a quiz question they got wrong. The server looks the question up itself. */
  mistake: z.object({ quizId: z.string().uuid(), position: z.number().int().min(1).max(60) }).optional(),
  /** A photo of a question or of the student's working. Shown to the model once and never stored. */
  photo: photoSchema.optional(),
});
export type MessageBody = z.infer<typeof messageBody>;

/** How much of the conversation a model sees. Older messages stay stored but are not sent. */
export const HISTORY_MESSAGES = 16;
export const HISTORY_CHARS = 12_000;
/** One answer never gets longer than this, whatever the model sends. */
export const MAX_BLOCKS = 40;
export const MAX_ANSWER_CHARS = 24_000;
const STORED_ANSWER_CHARS = 6000;
/** Working out a question from a photo takes more room and more time than an ordinary answer. */
export const PHOTO_MIN_OUTPUT_TOKENS = 3000;
const PHOTO_PATIENCE = 2;
/** Stored in place of the photo, so later answers know there was one. */
export const PHOTO_NOTE = '[The student sent a photo with this message. It is not kept.]';

/** Per student: a burst limit and a daily limit on questions (cheap protection, and the only one for the free built-in tutor). */
const PER_MINUTE = 20;
const PER_DAY = 300;
/** Answers being written at once on this instance, across all students. */
const DEFAULT_MAX_CONCURRENT = 25;
/** Failures in a row before the model is treated as down, and how long calls then fail fast. */
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 30_000;

type AbortReason = 'client' | 'first-chunk' | 'total';
type Outcome = 'ok' | 'client' | 'timeout' | 'failed' | 'empty' | 'refused';

export interface TutorServiceDeps {
  readonly db: Db;
  readonly limiter: RateLimiter;
  readonly model: TutorModel;
  readonly config: TutorConfig;
  readonly log: Logger;
  readonly now: () => Date;
  /** Only the part of the quizzes module the tutor needs. */
  readonly quizzes: Pick<QuizzesApi, 'mistake'>;
  /** The syllabus. An AI model gets the notes nearest to the question, so that it teaches what the student's school does. */
  readonly library?: TopicLibrary;
  readonly breaker?: CircuitBreaker;
  readonly maxConcurrent?: number;
}

const isApproach = (v: string | null): v is ApproachKind => APPROACH_KINDS.some((k) => k === v);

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
  private readonly budget: TokenBudget;
  private readonly breaker: CircuitBreaker;
  private inFlight = 0;

  constructor(private readonly deps: TutorServiceDeps) {
    this.budget = new TokenBudget(deps.db, { student: deps.config.studentDailyTokens, global: deps.config.globalDailyTokens }, 'tutor_usage', 'tutor');
    this.breaker = deps.breaker ?? new CircuitBreaker(BREAKER_THRESHOLD, BREAKER_COOLDOWN_MS);
  }

  /**
   * Answers one question as a stream of wire events. Problems found before anything is sent (a limit, a model that
   * does not answer at all) are thrown as ordinary HTTP errors; problems after that become an `error` event.
   * Closing the generator early (the student pressed Stop) stops the model and settles the cost.
   */
  async *answer(userId: string, input: MessageBody, clientSignal: AbortSignal, level: Level | null = null): AsyncGenerator<WireEvent, void, undefined> {
    const { limiter, model, config, log } = this.deps;
    const startedAt = Date.now();
    if (input.photo && !model.seesPhotos) throw validation('Photos are not switched on yet. Type the question instead.');

    const perMinute = await limiter.hit(`tutor:min:${userId}`, PER_MINUTE, 60);
    if (!perMinute.allowed) throw rateLimited(perMinute.retryAfterSec);
    // Before every other limit, and without the AI: someone in danger always gets this answer.
    if (needsCare(input.message)) {
      yield { type: 'start', approach: CARE.approach };
      for (const block of CARE.blocks) yield { type: 'block', block };
      const items = careFollowUps(input.message);
      if (items.length > 0) yield { type: 'followups', items };
      const answer = await this.save(userId, input, plainText(CARE.blocks), 'info', null);
      yield { type: 'done', answer };
      return;
    }
    const perDay = await limiter.hit(`tutor:day:${userId}`, PER_DAY, 24 * 60 * 60);
    if (!perDay.allowed) throw rateLimited(perDay.retryAfterSec);

    // Looked up from the student's own answers, so a browser cannot ask about someone else's quiz or an unanswered question.
    const mistake = input.mistake ? await this.deps.quizzes.mistake(userId, input.mistake.quizId, input.mistake.position) : null;
    if (input.mistake && !mistake) throw notFound('That question is not available to explain.');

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
    let answerId = '';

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
      const maxOutputTokens = input.photo ? Math.max(config.maxOutputTokens, PHOTO_MIN_OUTPUT_TOKENS) : config.maxOutputTokens;
      const request = { history, message: input.message, maxOutputTokens, ...(input.photo ? { photo: input.photo } : {}), ...(mistake ? { mistake: { ...mistake, topicId: curriculumTopicId(mistake.topicId) } } : {}), ...(level ? { level } : {}), ...this.syllabus(input.message, level) };
      if (model.metered) {
        inputEstimate = model.estimateInputTokens(request);
        try {
          reservation = await this.budget.reserve(userId, inputEstimate + maxOutputTokens, this.deps.now());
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
      firstTimer = setTimeout(() => abort('first-chunk'), input.photo ? Math.min(config.firstChunkTimeoutMs * PHOTO_PATIENCE, config.totalTimeoutMs) : config.firstChunkTimeoutMs);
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
        // A model that stops because the student left has not failed.
        if (outcome === 'ok' && blocks.length === 0) outcome = ctl.signal.reason === 'client' ? 'client' : 'empty';
      } catch (error) {
        if (ctl.signal.aborted && ctl.signal.reason === 'client') outcome = 'client';
        else {
          outcome = error instanceof RequestRefused ? 'refused' : 'failed';
          failure = error;
        }
      }

      if (outcome === 'ok') {
        try {
          answerId = await this.save(userId, input, plainText(blocks), kind, topic);
        } catch (error) {
          saved = false;
          log.error({ tutor: { message: error instanceof Error ? error.message : 'save failed' } }, 'tutor answer could not be saved');
        }
        if (saved) yield { type: 'done', answer: answerId };
        else yield { type: 'error', code: 'server' };
      } else if (outcome === 'refused') {
        const unreadable = failure instanceof RequestRefused && failure.reason === 'photo';
        if (!sentAnything) throw validation(unreadable ? 'I could not open that photo. Take it again, or type the question.' : 'I cannot help with that one. Ask me about something you are studying. If something is worrying you, please talk to an adult you trust.');
        yield { type: 'error', code: 'server' };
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
        else if (outcome === 'client' || outcome === 'refused') this.breaker.release();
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
    if (s.outcome === 'refused') return 0; // turned away before any work was done
    if (s.outcome === 'failed' && !s.received && s.failure instanceof ModelError) return 0;
    return s.reservation.tokens;
  }

  private syllabus(message: string, level: Level | null): { syllabus?: string } {
    const { library, model } = this.deps;
    const best = model.metered ? library?.search(message, level, 1)[0] : undefined;
    if (!best || best.score < 9 || best.coverage < 0.6) return {};
    const t = best.notes;
    return { syllabus: `${t.name} (${t.subjectName}, ${LEVEL_NAMES[t.level]}): ${t.summary}\n${t.facts.map((f) => `- ${f.term}: ${f.meaning}`).join('\n')}` };
  }

  /** Whether a full AI model answers, rather than the built-in tutor. */
  get ai(): boolean {
    return this.deps.model.metered;
  }

  /** Whether students can send photos: only a model that can see them makes this true. */
  get photos(): boolean {
    return this.deps.model.seesPhotos;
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
      kept.push({ role: row.role, text: row.body, kind: isApproach(row.kind) ? row.kind : null, topic: row.topic });
    }
    return kept.reverse();
  }

  private async save(userId: string, input: MessageBody, answer: string, kind: ApproachKind | null, topic: TopicId | null): Promise<string> {
    const now = this.deps.now();
    return this.deps.db.tx(async (tx) => {
      const conversation = await tx.first<{ id: string }>(
        `INSERT INTO tutor_conversations (user_id, client_id, created_at, updated_at) VALUES ($1, $2, $3, $3)
         ON CONFLICT (user_id, client_id) DO UPDATE SET updated_at = EXCLUDED.updated_at
         RETURNING id`,
        [userId, input.conversationId, now],
      );
      if (!conversation) throw new Error('conversation was not saved');
      await tx.query(`INSERT INTO tutor_messages (conversation_id, role, body, created_at) VALUES ($1, 'student', $2, $3)`, [conversation.id, input.photo ? `${input.message}\n\n${PHOTO_NOTE}` : input.message, now]);
      const row = await tx.first<{ id: string | number }>(`INSERT INTO tutor_messages (conversation_id, role, body, kind, topic, created_at) VALUES ($1, 'tutor', $2, $3, $4, $5) RETURNING id`, [conversation.id, answer, kind, topic, now]);
      return String(row?.id ?? '');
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
