import { z } from 'zod';
import { CircuitBreaker } from '../../platform/ai/breaker.js';
import { TokenBudget } from '../../platform/ai/budget.js';
import { runGuarded } from '../../platform/ai/guarded.js';
import type { FlashcardsConfig, TutorConfig } from '../../platform/config.js';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import type { Logger } from '../../platform/logger.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { NotesApi } from '../notes/index.js';
import { MAX_BACK, MAX_FRONT, normalize, verify } from './grounding.js';
import { RATINGS, schedule, type Rating } from './srs.js';
import type { CardWriter } from './writer.js';

export const MAX_DECKS = 50;
export const MAX_CARDS_PER_DECK = 500;
/** Shorter notes have nothing to build cards from. */
export const MIN_NOTE_CHARS = 80;
export const NEW_PER_SESSION = 10;
const GENERATIONS_PER_HOUR = 10;
const WRITES_PER_HOUR = 600;
const REVIEWS_PER_MINUTE = 240;
const BREAKER_THRESHOLD = 5;
const BREAKER_COOLDOWN_MS = 30_000;
const REVIEW_KEEP_DAYS = 365;

const uuid = z.string().uuid();
const plain = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .refine((v) => !v.includes('\u0000'), 'This contains a character that cannot be saved.');

export const deckBody = z.object({ title: plain(120).pipe(z.string().min(1, 'Give the deck a title.')) }).strict();
export const cardBody = z
  .object({
    front: plain(MAX_FRONT).pipe(z.string().min(1, 'Write the question.')),
    back: plain(MAX_BACK).pipe(z.string().min(1, 'Write the answer.')),
  })
  .strict();
export const generateBody = z
  .object({
    noteId: uuid,
    count: z.number().int().min(3).max(20).default(10),
    focus: plain(200).default(''),
    deckId: uuid.optional(),
  })
  .strict();
export const reviewBody = z.object({ rating: z.enum(RATINGS) }).strict();
export const studyQuery = z.object({ limit: z.coerce.number().int().min(1).max(50).default(20) });

export type Origin = 'ai' | 'basic' | 'you';

export interface DeckView {
  readonly id: string;
  readonly title: string;
  /** The note this deck was made from, or null for a deck made by hand or whose note was deleted. */
  readonly noteId: string | null;
  readonly noteTitle: string | null;
  readonly total: number;
  /** Cards to review now. */
  readonly due: number;
  /** Cards never studied. */
  readonly fresh: number;
  readonly updatedAt: string;
}

export interface CardView {
  readonly id: string;
  readonly front: string;
  readonly back: string;
  /** The sentence in the note this card is based on. Null for a card written by hand. */
  readonly quote: string | null;
  readonly origin: Origin;
  readonly reps: number;
  readonly intervalDays: number;
  /** Null until the card has been answered once. */
  readonly dueAt: string | null;
}

export interface StudyCard {
  readonly id: string;
  readonly front: string;
  readonly back: string;
  readonly quote: string | null;
  readonly state: 'new' | 'due';
}

export interface GenerateResult {
  /** Null when no card survived the check, in which case no deck was made. */
  readonly deck: DeckView | null;
  readonly created: readonly CardView[];
  /** Suggestions thrown away because they did not match the note. */
  readonly dropped: number;
  /** Questions that were already in the deck. */
  readonly duplicates: number;
  readonly mode: 'ai' | 'basic';
}

interface DeckRow {
  id: string;
  title: string;
  note_id: string | null;
  updated_at: Date;
  total: number;
  due: number;
  fresh: number;
}

interface CardRow {
  id: string;
  front: string;
  back: string;
  quote: string | null;
  origin: Origin;
  reps: number;
  interval_days: number;
  ease: number;
  lapses: number;
  due_at: Date | null;
}

const cardView = (r: CardRow): CardView => ({ id: r.id, front: r.front, back: r.back, quote: r.quote, origin: r.origin, reps: r.reps, intervalDays: r.interval_days, dueAt: r.due_at ? r.due_at.toISOString() : null });

const CARD_COLUMNS = 'id, front, back, quote, origin, reps, interval_days, ease, lapses, due_at';
const frontKey = (front: string): string => normalize(front);
const isUniqueViolation = (error: unknown): boolean => typeof error === 'object' && error !== null && Reflect.get(error, 'code') === '23505';

export interface FlashcardsDeps {
  readonly db: Db;
  readonly limiter: RateLimiter;
  readonly writer: CardWriter;
  readonly notes: NotesApi;
  readonly config: FlashcardsConfig;
  /** The AI provider's deadline, shared with the tutor. */
  readonly provider: Pick<TutorConfig, 'totalTimeoutMs'>;
  readonly log: Logger;
  readonly now: () => Date;
  readonly breaker?: CircuitBreaker;
}

/**
 * Flashcards made from the student's own notes, the way a notebook assistant answers only from its sources: every
 * generated card must quote the note, and a card whose quote is not really in the note is discarded. Cards are studied
 * with spaced repetition. A student can also write cards by hand.
 */
export class FlashcardsService {
  private readonly deps: FlashcardsDeps;
  private readonly budget: TokenBudget;
  private readonly breaker: CircuitBreaker;

  constructor(deps: FlashcardsDeps) {
    this.deps = deps;
    this.budget = new TokenBudget(deps.db, { student: deps.config.userDailyTokens, global: deps.config.globalDailyTokens }, 'flashcards_usage', 'flashcard writer');
    this.breaker = deps.breaker ?? new CircuitBreaker(BREAKER_THRESHOLD, BREAKER_COOLDOWN_MS);
  }

  // -- decks -----------------------------------------------------------------------------------------------------------

  async decks(userId: string): Promise<{ decks: DeckView[]; limit: number }> {
    const rows = await this.deckRows(this.deps.db, userId, null);
    return { decks: await this.deckViews(userId, rows), limit: MAX_DECKS };
  }

  async deck(userId: string, id: string): Promise<{ deck: DeckView; cards: CardView[] }> {
    const row = await this.ownDeck(userId, id);
    const cards = await this.deps.db.query<CardRow>(`SELECT ${CARD_COLUMNS} FROM flashcards WHERE deck_id = $1 ORDER BY seq`, [id]);
    return { deck: (await this.deckViews(userId, [row]))[0] as DeckView, cards: cards.map(cardView) };
  }

  async createDeck(userId: string, title: string): Promise<DeckView> {
    await this.throttleWrites(userId);
    const at = this.deps.now();
    const id = await this.deps.db.tx(async (tx) => {
      await this.lockUser(tx, userId);
      await this.assertRoomForDeck(tx, userId);
      const row = await tx.first<{ id: string }>('INSERT INTO flashcard_decks (user_id, title, created_at, updated_at) VALUES ($1, $2, $3, $3) RETURNING id', [userId, title, at]);
      if (!row) throw new Error('deck insert failed');
      return row.id;
    });
    return (await this.deckViews(userId, await this.deckRows(this.deps.db, userId, id)))[0] as DeckView;
  }

  async renameDeck(userId: string, id: string, title: string): Promise<DeckView> {
    await this.ownDeck(userId, id);
    await this.throttleWrites(userId);
    await this.deps.db.query('UPDATE flashcard_decks SET title = $3, updated_at = $4 WHERE id = $1 AND user_id = $2', [id, userId, title, this.deps.now()]);
    return (await this.deckViews(userId, await this.deckRows(this.deps.db, userId, id)))[0] as DeckView;
  }

  async deleteDeck(userId: string, id: string): Promise<void> {
    if (!uuid.safeParse(id).success) throw notFound('No such deck.');
    const rows = await this.deps.db.query('DELETE FROM flashcard_decks WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (rows.length === 0) throw notFound('No such deck.');
  }

  // -- cards -----------------------------------------------------------------------------------------------------------

  async addCard(userId: string, deckId: string, input: z.infer<typeof cardBody>): Promise<CardView> {
    await this.ownDeck(userId, deckId);
    await this.throttleWrites(userId);
    try {
      return await this.deps.db.tx(async (tx) => {
        await this.lockUser(tx, userId);
        const count = (await tx.first<{ n: number }>('SELECT count(*)::int AS n FROM flashcards WHERE deck_id = $1', [deckId]))?.n ?? 0;
        if (count >= MAX_CARDS_PER_DECK) throw conflict(`A deck holds ${String(MAX_CARDS_PER_DECK)} cards at most. Start another deck.`);
        const row = await tx.first<CardRow>(
          `INSERT INTO flashcards (deck_id, user_id, front, back, origin, front_key, created_at) VALUES ($1, $2, $3, $4, 'you', $5, $6) RETURNING ${CARD_COLUMNS}`,
          [deckId, userId, input.front, input.back, frontKey(input.front), this.deps.now()],
        );
        if (!row) throw new Error('card insert failed');
        await tx.query('UPDATE flashcard_decks SET updated_at = $2 WHERE id = $1', [deckId, this.deps.now()]);
        return cardView(row);
      });
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('This question is already in the deck.');
      throw error;
    }
  }

  async editCard(userId: string, id: string, input: z.infer<typeof cardBody>): Promise<CardView> {
    if (!uuid.safeParse(id).success) throw notFound('No such card.');
    await this.throttleWrites(userId);
    try {
      const row = await this.deps.db.first<CardRow>(`UPDATE flashcards SET front = $3, back = $4, front_key = $5 WHERE id = $1 AND user_id = $2 RETURNING ${CARD_COLUMNS}`, [id, userId, input.front, input.back, frontKey(input.front)]);
      if (!row) throw notFound('No such card.');
      return cardView(row);
    } catch (error) {
      if (isUniqueViolation(error)) throw conflict('This question is already in the deck.');
      throw error;
    }
  }

  async deleteCard(userId: string, id: string): Promise<void> {
    if (!uuid.safeParse(id).success) throw notFound('No such card.');
    const rows = await this.deps.db.query('DELETE FROM flashcards WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (rows.length === 0) throw notFound('No such card.');
  }

  // -- making cards from a note ----------------------------------------------------------------------------------------

  async generate(userId: string, input: z.infer<typeof generateBody>, clientSignal: AbortSignal): Promise<GenerateResult> {
    const { db, limiter, writer, config } = this.deps;
    // Everything that can be refused is refused before any money is spent.
    const note = await this.deps.notes.get(userId, input.noteId);
    if (note.body.length < MIN_NOTE_CHARS) throw validation(`This note is too short to make cards from. Write at least ${String(MIN_NOTE_CHARS)} characters.`);
    if (input.deckId) {
      await this.ownDeck(userId, input.deckId);
      const count = (await db.first<{ n: number }>('SELECT count(*)::int AS n FROM flashcards WHERE deck_id = $1', [input.deckId]))?.n ?? 0;
      if (count >= MAX_CARDS_PER_DECK) throw conflict(`This deck is full (${String(MAX_CARDS_PER_DECK)} cards). Start another deck.`);
    } else {
      await this.assertRoomForDeck(db, userId);
    }
    const gate = await limiter.hit(`flashcards:generate:${userId}`, GENERATIONS_PER_HOUR, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    const request = { title: note.title, body: note.body, count: input.count, focus: input.focus, maxOutputTokens: config.maxOutputTokens };
    const result = await runGuarded(
      { budget: this.budget, breaker: this.breaker, log: this.deps.log, now: this.deps.now, timeoutMs: this.deps.provider.totalTimeoutMs },
      { userId, feature: 'flashcard writing', metered: writer.metered, reserveTokens: writer.estimateInputTokens(request) + config.maxOutputTokens, clientSignal, run: (signal) => writer.write(request, signal) },
    );

    // Trust nothing the writer said: keep a card only if its quote is really in the note.
    const normalizedNote = normalize(note.body);
    const verified: Array<{ front: string; back: string; quote: string }> = [];
    let dropped = 0;
    for (const raw of result.cards.slice(0, input.count)) {
      const verdict = verify(raw, normalizedNote);
      if (verdict.ok) verified.push(verdict.card);
      else dropped += 1;
    }
    if (verified.length === 0) return { deck: null, created: [], dropped, duplicates: 0, mode: writer.mode };

    const at = this.deps.now();
    const stored = await db.tx(async (tx) => {
      await this.lockUser(tx, userId);
      let deckId = input.deckId;
      if (deckId) {
        if (!(await tx.first('SELECT 1 FROM flashcard_decks WHERE id = $1 AND user_id = $2 FOR UPDATE', [deckId, userId]))) throw notFound('No such deck.');
      } else {
        await this.assertRoomForDeck(tx, userId);
        const made = await tx.first<{ id: string }>('INSERT INTO flashcard_decks (user_id, title, note_id, created_at, updated_at) VALUES ($1, $2, $3, $4, $4) RETURNING id', [userId, note.title, note.id, at]);
        if (!made) throw new Error('deck insert failed');
        deckId = made.id;
      }
      const have = (await tx.first<{ n: number }>('SELECT count(*)::int AS n FROM flashcards WHERE deck_id = $1', [deckId]))?.n ?? 0;
      let room = MAX_CARDS_PER_DECK - have;
      const created: CardRow[] = [];
      let duplicates = 0;
      let overflow = 0;
      for (const card of verified) {
        if (room <= 0) {
          overflow += 1;
          continue;
        }
        const row = await tx.first<CardRow>(
          `INSERT INTO flashcards (deck_id, user_id, front, back, quote, origin, front_key, created_at) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
           ON CONFLICT (deck_id, front_key) DO NOTHING RETURNING ${CARD_COLUMNS}`,
          [deckId, userId, card.front, card.back, card.quote, writer.mode, frontKey(card.front), at],
        );
        if (row) {
          created.push(row);
          room -= 1;
        } else duplicates += 1;
      }
      if (created.length > 0) await tx.query('UPDATE flashcard_decks SET updated_at = $2 WHERE id = $1', [deckId, at]);
      return { deckId, created, duplicates, overflow };
    });
    const deck = (await this.deckViews(userId, await this.deckRows(db, userId, stored.deckId)))[0] as DeckView;
    return { deck, created: stored.created.map(cardView), dropped: dropped + stored.overflow, duplicates: stored.duplicates, mode: writer.mode };
  }

  // -- studying --------------------------------------------------------------------------------------------------------

  /** Cards to study now: everything that is due (oldest first), then a few new ones. */
  async study(userId: string, deckId: string, limit: number): Promise<{ cards: StudyCard[]; remaining: { due: number; fresh: number } }> {
    await this.ownDeck(userId, deckId);
    const now = this.deps.now();
    const due = await this.deps.db.query<CardRow>(`SELECT ${CARD_COLUMNS} FROM flashcards WHERE deck_id = $1 AND due_at <= $2 ORDER BY due_at, seq LIMIT $3`, [deckId, now, limit]);
    const room = Math.min(NEW_PER_SESSION, limit - due.length);
    const fresh = room > 0 ? await this.deps.db.query<CardRow>(`SELECT ${CARD_COLUMNS} FROM flashcards WHERE deck_id = $1 AND due_at IS NULL ORDER BY seq LIMIT $2`, [deckId, room]) : [];
    const counts = await this.deps.db.first<{ due: number; fresh: number }>(
      `SELECT count(*) FILTER (WHERE due_at <= $2)::int AS due, count(*) FILTER (WHERE due_at IS NULL)::int AS fresh FROM flashcards WHERE deck_id = $1`,
      [deckId, now],
    );
    const pick = (r: CardRow, state: 'new' | 'due'): StudyCard => ({ id: r.id, front: r.front, back: r.back, quote: r.quote, state });
    return { cards: [...due.map((r) => pick(r, 'due')), ...fresh.map((r) => pick(r, 'new'))], remaining: { due: counts?.due ?? 0, fresh: counts?.fresh ?? 0 } };
  }

  /** Records an answer and schedules the card. A card that is not due is refused, so a double tap counts once. */
  async review(userId: string, cardId: string, rating: Rating): Promise<CardView> {
    if (!uuid.safeParse(cardId).success) throw notFound('No such card.');
    const gate = await this.deps.limiter.hit(`flashcards:review:${userId}`, REVIEWS_PER_MINUTE, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const now = this.deps.now();
    return this.deps.db.tx(async (tx) => {
      const card = await tx.first<CardRow & { deck_id: string }>(`SELECT ${CARD_COLUMNS}, deck_id FROM flashcards WHERE id = $1 AND user_id = $2 FOR UPDATE`, [cardId, userId]);
      if (!card) throw notFound('No such card.');
      if (card.due_at && card.due_at.getTime() > now.getTime()) throw conflict('This card is not due yet.');
      const next = schedule({ reps: card.reps, intervalDays: card.interval_days, ease: Number(card.ease), lapses: card.lapses }, rating);
      const dueAt = new Date(now.getTime() + next.dueInMinutes * 60_000);
      const row = await tx.first<CardRow>(
        `UPDATE flashcards SET reps = $2, interval_days = $3, ease = $4, lapses = $5, due_at = $6, last_reviewed_at = $7 WHERE id = $1 RETURNING ${CARD_COLUMNS}`,
        [cardId, next.reps, next.intervalDays, next.ease, next.lapses, dueAt, now],
      );
      if (!row) throw new Error('review update failed');
      await tx.query('INSERT INTO flashcard_reviews (card_id, user_id, rating, interval_days, reviewed_at) VALUES ($1, $2, $3, $4, $5)', [cardId, userId, rating, next.intervalDays, now]);
      return cardView(row);
    });
  }

  async purge(): Promise<void> {
    const now = this.deps.now();
    await this.budget.purge(now);
    await this.deps.db.query(`DELETE FROM flashcard_reviews WHERE reviewed_at < $1::timestamptz - make_interval(days => ${String(REVIEW_KEEP_DAYS)})`, [now]);
  }

  // -- helpers ---------------------------------------------------------------------------------------------------------

  private async deckRows(db: Db, userId: string, id: string | null): Promise<DeckRow[]> {
    return db.query<DeckRow>(
      `SELECT d.id, d.title, d.note_id, d.updated_at,
              count(c.id)::int AS total,
              (count(*) FILTER (WHERE c.due_at <= $3))::int AS due,
              (count(*) FILTER (WHERE c.due_at IS NULL AND c.id IS NOT NULL))::int AS fresh
         FROM flashcard_decks d LEFT JOIN flashcards c ON c.deck_id = d.id
        WHERE d.user_id = $1 AND ($2::uuid IS NULL OR d.id = $2)
        GROUP BY d.id ORDER BY d.updated_at DESC, d.id LIMIT ${String(MAX_DECKS)}`,
      [userId, id, this.deps.now()],
    );
  }

  private async deckViews(userId: string, rows: readonly DeckRow[]): Promise<DeckView[]> {
    const titles = await this.deps.notes.titles(userId, rows.flatMap((r) => (r.note_id ? [r.note_id] : [])));
    return rows.map((r) => {
      const noteTitle = r.note_id ? (titles.get(r.note_id) ?? null) : null;
      return { id: r.id, title: r.title, noteId: noteTitle === null ? null : r.note_id, noteTitle, total: r.total, due: r.due, fresh: r.fresh, updatedAt: r.updated_at.toISOString() };
    });
  }

  private async ownDeck(userId: string, id: string): Promise<DeckRow> {
    if (!uuid.safeParse(id).success) throw notFound('No such deck.');
    const row = (await this.deckRows(this.deps.db, userId, id))[0];
    if (!row) throw notFound('No such deck.');
    return row;
  }

  private async assertRoomForDeck(db: Db, userId: string): Promise<void> {
    const count = (await db.first<{ n: number }>('SELECT count(*)::int AS n FROM flashcard_decks WHERE user_id = $1', [userId]))?.n ?? 0;
    if (count >= MAX_DECKS) throw conflict(`You have ${String(MAX_DECKS)} decks, which is the most. Delete one you no longer need.`);
  }

  /** Serialises a student's writes so two quick requests cannot both slip past a limit. */
  private async lockUser(tx: Db, userId: string): Promise<void> {
    await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`flashcards:${userId}`]);
  }

  private async throttleWrites(userId: string): Promise<void> {
    const gate = await this.deps.limiter.hit(`flashcards:write:${userId}`, WRITES_PER_HOUR, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }
}

