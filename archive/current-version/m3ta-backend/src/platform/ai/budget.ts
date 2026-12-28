import type { Db } from '../db.js';
import { quotaExceeded } from '../errors.js';

/** The tables that hold a feature's daily spend (each feature owns its own, so each can move out on its own). */
export type UsageTable = 'tutor_usage' | 'authoring_usage' | 'flashcards_usage';

const GLOBAL = 'global';
const userScope = (userId: string): string => `user:${userId}`;

export const utcDay = (now: Date): string => now.toISOString().slice(0, 10);

/** Seconds until the next UTC midnight, when the daily budgets start over. */
export const secondsToReset = (now: Date): number => {
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
};

export interface Reservation {
  readonly day: string;
  readonly userId: string;
  readonly tokens: number;
}

/**
 * Daily token budgets. Before a model call the worst case is reserved (atomically, so parallel requests cannot
 * overshoot); afterwards the reservation is replaced by what was really used. Two budgets apply: one per student,
 * and one for everyone, which is the ceiling on the bill.
 */
export class TokenBudget {
  private readonly db: Db;
  private readonly limits: { readonly student: number; readonly global: number };
  private readonly table: UsageTable;
  private readonly feature: string;

  constructor(
    db: Db,
    limits: { readonly student: number; readonly global: number },
    table: UsageTable,
    /** Words for the person who is turned away, e.g. "tutor" gives "the tutor has reached its limit". */
    feature = 'tutor',
  ) {
    this.db = db;
    this.limits = limits;
    this.table = table;
    this.feature = feature;
  }

  /** Throws a 429 when either budget would be exceeded; nothing is reserved in that case. */
  async reserve(userId: string, tokens: number, now: Date): Promise<Reservation> {
    const day = utcDay(now);
    const retry = secondsToReset(now);
    if (tokens > this.limits.student) throw quotaExceeded(`This is too big for your daily ${this.feature} allowance. Try something shorter.`, retry);
    await this.db.tx(async (tx) => {
      const claim = async (scope: string, limit: number): Promise<boolean> =>
        Boolean(
          await tx.first(
            `INSERT INTO ${this.table} (day, scope, tokens, requests) VALUES ($1, $2, $3, 1)
             ON CONFLICT (day, scope) DO UPDATE SET tokens = ${this.table}.tokens + $3, requests = ${this.table}.requests + 1
             WHERE ${this.table}.tokens + $3 <= $4
             RETURNING tokens`,
            [day, scope, tokens, limit],
          ),
        );
      if (!(await claim(GLOBAL, this.limits.global))) throw quotaExceeded(`The ${this.feature} has reached its limit for today. It starts again at midnight UTC.`, retry);
      if (!(await claim(userScope(userId), this.limits.student))) throw quotaExceeded(`You've used today's ${this.feature} allowance. It starts again at midnight UTC.`, retry);
    });
    return { day, userId, tokens };
  }

  /** Replaces the reservation with the real cost (0 refunds it in full). */
  async settle(reservation: Reservation, actualTokens: number): Promise<void> {
    const delta = Math.max(0, Math.round(actualTokens)) - reservation.tokens;
    if (delta === 0) return;
    await this.db.query(
      `UPDATE ${this.table} SET tokens = GREATEST(0, tokens + $3) WHERE day = $1 AND scope = ANY($2::text[])`,
      [reservation.day, [GLOBAL, userScope(reservation.userId)], delta],
    );
  }

  /** Tokens used today by one student. */
  async usedToday(userId: string, now: Date): Promise<number> {
    const row = await this.db.first<{ tokens: number }>(`SELECT tokens FROM ${this.table} WHERE day = $1 AND scope = $2`, [utcDay(now), userScope(userId)]);
    return row?.tokens ?? 0;
  }

  async purge(now: Date): Promise<void> {
    await this.db.query(`DELETE FROM ${this.table} WHERE day < ($1::date - 90)`, [utcDay(now)]);
  }
}
