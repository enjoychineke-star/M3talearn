import type { Db } from './db.js';
import type { Logger } from './logger.js';

/**
 * A small Postgres-backed job queue. Callers insert jobs inside the same transaction as the change that needs them
 * (so "password reset requested" and "send the e-mail" succeed or fail together), and the worker process runs them.
 */
export interface EnqueueOptions {
  readonly runAt?: Date;
  readonly maxAttempts?: number;
}

export async function enqueue(db: Db, type: string, payload: unknown, opts: EnqueueOptions = {}): Promise<string> {
  const row = await db.first<{ id: string }>(
    `INSERT INTO jobs (type, payload, run_at, max_attempts) VALUES ($1, $2::jsonb, $3, $4) RETURNING id`,
    [type, JSON.stringify(payload), opts.runAt ?? new Date(), opts.maxAttempts ?? 5],
  );
  if (!row) throw new Error('Could not enqueue job');
  return row.id;
}

/** Deletes finished jobs after two weeks. Called by the worker. */
export async function purgeFinishedJobs(db: Db): Promise<number> {
  const rows = await db.query<{ n: number }>(`WITH d AS (DELETE FROM jobs WHERE status IN ('done', 'failed') AND finished_at < now() - interval '14 days' RETURNING 1) SELECT count(*) AS n FROM d`);
  return rows[0]?.n ?? 0;
}

export type JobHandler = (payload: unknown, ctx: { db: Db; log: Logger }) => Promise<void>;

/** What a module gets when it registers its background work. */
export interface WorkerRegistry {
  /** Run `handler` for every job of this type. */
  handle(type: string, handler: JobHandler): void;
  /** Run `task` now and then every `everyMs` (idempotent clean-up and roll-ups). */
  every(name: string, everyMs: number, task: (ctx: { db: Db; log: Logger }) => Promise<void>): void;
}

interface Claimed {
  id: string;
  type: string;
  payload: unknown;
  attempts: number;
  max_attempts: number;
}

const STUCK_AFTER = '10 minutes';

export class JobRunner implements WorkerRegistry {
  private readonly handlers = new Map<string, JobHandler>();
  private readonly periodic: Array<{ name: string; everyMs: number; task: (ctx: { db: Db; log: Logger }) => Promise<void> }> = [];
  private timers: NodeJS.Timeout[] = [];
  private stopped = true;
  private loop: Promise<void> | undefined;

  constructor(
    private readonly db: Db,
    private readonly log: Logger,
    private readonly pollMs = 1000,
  ) {}

  handle(type: string, handler: JobHandler): void {
    if (this.handlers.has(type)) throw new Error(`Two handlers for job type ${type}`);
    this.handlers.set(type, handler);
  }

  every(name: string, everyMs: number, task: (ctx: { db: Db; log: Logger }) => Promise<void>): void {
    this.periodic.push({ name, everyMs, task });
  }

  /** Claims and runs one job. Returns false when the queue is empty. */
  async runOnce(): Promise<boolean> {
    const job = await this.db.first<Claimed>(
      `UPDATE jobs SET status = 'running', locked_at = now(), attempts = attempts + 1
        WHERE id = (SELECT id FROM jobs
                     WHERE (status = 'queued' AND run_at <= now())
                        OR (status = 'running' AND locked_at < now() - interval '${STUCK_AFTER}')
                     ORDER BY run_at FOR UPDATE SKIP LOCKED LIMIT 1)
        RETURNING id, type, payload, attempts, max_attempts`,
    );
    if (!job) return false;
    const handler = this.handlers.get(job.type);
    try {
      if (!handler) throw new Error(`No handler for job type ${job.type}`);
      await handler(job.payload, { db: this.db, log: this.log });
      // The payload may carry a one-time link, so once the job is done only its type is kept.
      await this.db.query(`UPDATE jobs SET status = 'done', finished_at = now(), locked_at = NULL, payload = '{}'::jsonb WHERE id = $1`, [job.id]);
    } catch (error) {
      const message = error instanceof Error ? error.message.slice(0, 500) : 'Unknown error';
      if (job.attempts >= job.max_attempts) {
        this.log.error({ jobId: job.id, type: job.type, err: message }, 'job failed for good');
        await this.db.query(`UPDATE jobs SET status = 'failed', finished_at = now(), locked_at = NULL, last_error = $2 WHERE id = $1`, [job.id, message]);
      } else {
        const delaySec = Math.min(3600, 30 * 2 ** (job.attempts - 1));
        this.log.warn({ jobId: job.id, type: job.type, attempt: job.attempts, retryInSec: delaySec, err: message }, 'job failed, will retry');
        await this.db.query(
          `UPDATE jobs SET status = 'queued', locked_at = NULL, last_error = $2, run_at = now() + make_interval(secs => $3) WHERE id = $1`,
          [job.id, message, delaySec],
        );
      }
    }
    return true;
  }

  /** Runs every ready job, then returns. Used by tests and by one-off scripts. */
  async drain(max = 1000): Promise<number> {
    let ran = 0;
    while (ran < max && (await this.runOnce())) ran += 1;
    return ran;
  }

  /** Runs one periodic task now, whenever it last ran. */
  async runPeriodic(name: string): Promise<void> {
    const found = this.periodic.find((p) => p.name === name);
    if (!found) throw new Error(`No periodic task called ${name}`);
    await found.task({ db: this.db, log: this.log });
  }

  /** Runs every periodic task once. For hosts with no worker process, where a daily timer calls this. One failure does not stop the rest. */
  async runAllPeriodic(): Promise<void> {
    for (const p of this.periodic) {
      try {
        await p.task({ db: this.db, log: this.log });
      } catch (error) {
        this.log.error({ task: p.name, err: error instanceof Error ? error.message : String(error) }, 'periodic task failed');
      }
    }
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    for (const p of this.periodic) {
      const run = () => {
        p.task({ db: this.db, log: this.log }).catch((error: unknown) => this.log.error({ task: p.name, err: error instanceof Error ? error.message : String(error) }, 'periodic task failed'));
      };
      run();
      this.timers.push(setInterval(run, p.everyMs));
    }
    this.loop = (async () => {
      while (!this.stopped) {
        let worked = false;
        try {
          worked = await this.runOnce();
        } catch (error) {
          this.log.error({ err: error instanceof Error ? error.message : String(error) }, 'worker loop error');
        }
        if (!worked) await new Promise((r) => setTimeout(r, this.pollMs));
      }
    })();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    await this.loop;
  }
}
