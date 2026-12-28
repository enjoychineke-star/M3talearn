import type { Db } from './db.js';

export interface RateDecision {
  readonly allowed: boolean;
  /** When not allowed: seconds until the oldest counted event leaves the window. */
  readonly retryAfterSec: number;
}

/**
 * Sliding-window limiter stored in Postgres, so it holds across app instances and restarts.
 * Buckets are plain strings such as "login:ip:203.0.113.4" or "join-miss:user:<id>".
 */
export class RateLimiter {
  private readonly db: Db;

  constructor(db: Db) {
    this.db = db;
  }

  /** Counts an event, unless the bucket is already full. Atomic per bucket. */
  async hit(bucket: string, limit: number, windowSec: number): Promise<RateDecision> {
    return this.db.tx(async (tx) => {
      await tx.query('SELECT pg_advisory_xact_lock(hashtext($1))', [bucket]);
      const state = await this.state(tx, bucket, windowSec);
      if (state.count >= limit) return { allowed: false, retryAfterSec: state.retryAfterSec };
      await tx.query('INSERT INTO rate_events (bucket) VALUES ($1)', [bucket]);
      return { allowed: true, retryAfterSec: 0 };
    });
  }

  /** Is the bucket under its limit? Does not count anything. */
  async check(bucket: string, limit: number, windowSec: number): Promise<RateDecision> {
    const state = await this.state(this.db, bucket, windowSec);
    return state.count >= limit ? { allowed: false, retryAfterSec: state.retryAfterSec } : { allowed: true, retryAfterSec: 0 };
  }

  /** Counts an event without checking (used for failures: check first, record only when it failed). */
  async record(bucket: string): Promise<void> {
    await this.db.query('INSERT INTO rate_events (bucket) VALUES ($1)', [bucket]);
  }

  async clear(bucket: string): Promise<void> {
    await this.db.query('DELETE FROM rate_events WHERE bucket = $1', [bucket]);
  }

  /** Deletes events older than a day. Called by the worker. */
  async purge(): Promise<number> {
    const rows = await this.db.query<{ n: number }>(`WITH d AS (DELETE FROM rate_events WHERE at < now() - interval '1 day' RETURNING 1) SELECT count(*) AS n FROM d`);
    return rows[0]?.n ?? 0;
  }

  private async state(db: Db, bucket: string, windowSec: number): Promise<{ count: number; retryAfterSec: number }> {
    const row = await db.first<{ count: number; wait: number | null }>(
      `SELECT count(*) AS count,
              CEIL(EXTRACT(EPOCH FROM (min(at) + make_interval(secs => $2) - now())))::int AS wait
         FROM rate_events WHERE bucket = $1 AND at > now() - make_interval(secs => $2)`,
      [bucket, windowSec],
    );
    return { count: row?.count ?? 0, retryAfterSec: Math.max(1, row?.wait ?? 1) };
  }
}
