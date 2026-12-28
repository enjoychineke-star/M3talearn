import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';

export const MAX_NOTES = 200;
export const MAX_TITLE = 120;
export const MAX_BODY = 20_000;
const WRITES_PER_HOUR = 120;
const PREVIEW_CHARS = 140;

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    // A NUL byte is not text and Postgres refuses it; reject it here with a clear message instead of a 500.
    .refine((v) => !v.includes('\u0000'), 'This contains a character that cannot be saved.');

export const noteBody = z
  .object({
    title: text(MAX_TITLE).pipe(z.string().min(1, 'Give the note a title.')),
    body: text(MAX_BODY),
  })
  .strict();
export type NoteBody = z.infer<typeof noteBody>;

const uuid = z.string().uuid();

export interface NoteSummary {
  readonly id: string;
  readonly title: string;
  /** The first words of the note, on one line. */
  readonly preview: string;
  readonly chars: number;
  readonly updatedAt: string;
}

export interface NoteView {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly createdAt: string;
  readonly updatedAt: string;
}

interface NoteRow {
  id: string;
  title: string;
  body: string;
  created_at: Date;
  updated_at: Date;
}

const view = (row: NoteRow): NoteView => ({ id: row.id, title: row.title, body: row.body, createdAt: row.created_at.toISOString(), updatedAt: row.updated_at.toISOString() });

/** A student's own notes. Every read and write is scoped to the student, so another student's note is simply "not found". */
export class NotesService {
  private readonly db: Db;
  private readonly limiter: RateLimiter;
  private readonly now: () => Date;

  constructor(db: Db, limiter: RateLimiter, now: () => Date) {
    this.db = db;
    this.limiter = limiter;
    this.now = now;
  }

  async list(userId: string): Promise<NoteSummary[]> {
    const rows = await this.db.query<{ id: string; title: string; head: string; chars: number; updated_at: Date }>(
      `SELECT id, title, left(body, 400) AS head, char_length(body) AS chars, updated_at FROM notes WHERE user_id = $1 ORDER BY updated_at DESC, id LIMIT ${String(MAX_NOTES)}`,
      [userId],
    );
    return rows.map((r) => ({ id: r.id, title: r.title, preview: r.head.replace(/\s+/g, ' ').trim().slice(0, PREVIEW_CHARS), chars: Number(r.chars), updatedAt: r.updated_at.toISOString() }));
  }

  /** The note, or null when it does not exist or is not this student's. */
  async find(userId: string, id: string): Promise<NoteView | null> {
    if (!uuid.safeParse(id).success) return null;
    const row = await this.db.first<NoteRow>('SELECT * FROM notes WHERE id = $1 AND user_id = $2', [id, userId]);
    return row ? view(row) : null;
  }

  async get(userId: string, id: string): Promise<NoteView> {
    const found = await this.find(userId, id);
    if (!found) throw notFound('No such note.');
    return found;
  }

  /** Titles for a set of note ids (the student's own only), for other modules that show where something came from. */
  async titles(userId: string, ids: readonly string[]): Promise<Map<string, string>> {
    const valid = ids.filter((id) => uuid.safeParse(id).success);
    if (valid.length === 0) return new Map();
    const rows = await this.db.query<{ id: string; title: string }>('SELECT id, title FROM notes WHERE user_id = $1 AND id = ANY($2::uuid[])', [userId, valid]);
    return new Map(rows.map((r) => [r.id, r.title]));
  }

  async create(userId: string, input: NoteBody): Promise<NoteView> {
    await this.throttle(userId);
    const at = this.now();
    return this.db.tx(async (tx) => {
      // Two quick saves must not both slip past the limit.
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`notes:${userId}`]);
      const count = (await tx.first<{ n: number }>('SELECT count(*)::int AS n FROM notes WHERE user_id = $1', [userId]))?.n ?? 0;
      if (count >= MAX_NOTES) throw conflict(`You have ${String(MAX_NOTES)} notes, which is the most. Delete one you no longer need.`);
      const row = await tx.first<NoteRow>('INSERT INTO notes (user_id, title, body, created_at, updated_at) VALUES ($1, $2, $3, $4, $4) RETURNING *', [userId, input.title, input.body, at]);
      if (!row) throw new Error('note insert failed');
      return view(row);
    });
  }

  async update(userId: string, id: string, input: NoteBody): Promise<NoteView> {
    if (!uuid.safeParse(id).success) throw notFound('No such note.');
    await this.throttle(userId);
    const row = await this.db.first<NoteRow>('UPDATE notes SET title = $3, body = $4, updated_at = $5 WHERE id = $1 AND user_id = $2 RETURNING *', [id, userId, input.title, input.body, this.now()]);
    if (!row) throw notFound('No such note.');
    return view(row);
  }

  async remove(userId: string, id: string): Promise<void> {
    if (!uuid.safeParse(id).success) throw notFound('No such note.');
    const rows = await this.db.query('DELETE FROM notes WHERE id = $1 AND user_id = $2 RETURNING id', [id, userId]);
    if (rows.length === 0) throw notFound('No such note.');
  }

  private async throttle(userId: string): Promise<void> {
    const gate = await this.limiter.hit(`notes:write:${userId}`, WRITES_PER_HOUR, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
  }
}
