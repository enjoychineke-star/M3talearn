import pg from 'pg';

/**
 * The only way modules talk to Postgres. A Db is either the pool or one transaction; code that receives a Db
 * does not need to know which. Rows are typed by the caller; modules only read and write their own tables.
 */
export interface Db {
  query<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T[]>;
  /** The first row, or undefined. */
  first<T extends object = Record<string, unknown>>(sql: string, params?: readonly unknown[]): Promise<T | undefined>;
  /** Runs fn inside BEGIN/COMMIT. A throw rolls everything back. Nested calls reuse the same transaction. */
  tx<T>(fn: (db: Db) => Promise<T>): Promise<T>;
}

// Postgres returns bigint (count(*)) and numeric as strings by default. We ask for numbers where it is safe.
pg.types.setTypeParser(20, (v) => Number.parseInt(v, 10));
pg.types.setTypeParser(1700, (v) => Number.parseFloat(v));

class Executor implements Db {
  constructor(
    private readonly client: pg.Pool | pg.PoolClient,
    private readonly inTx: boolean,
    private readonly pool: pg.Pool,
  ) {}

  async query<T extends object>(sql: string, params: readonly unknown[] = []): Promise<T[]> {
    const result = await this.client.query(sql, [...params]);
    return result.rows as T[];
  }

  async first<T extends object>(sql: string, params: readonly unknown[] = []): Promise<T | undefined> {
    const rows = await this.query<T>(sql, params);
    return rows[0];
  }

  async tx<T>(fn: (db: Db) => Promise<T>): Promise<T> {
    if (this.inTx) return fn(this);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(new Executor(client, true, this.pool));
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }
}

export interface Database extends Db {
  close(): Promise<void>;
}

export function createDatabase(connectionString: string, opts: { max?: number; idleMs?: number; onPool?: (pool: pg.Pool) => void } = {}): Database {
  // Opening a connection can cost half a second, and a page needs several: keep them between a student's clicks.
  const pool = new pg.Pool({ connectionString, max: opts.max ?? 10, idleTimeoutMillis: opts.idleMs ?? 10 * 60_000, statement_timeout: 15_000 });
  opts.onPool?.(pool);
  pool.on('error', () => {
    /* an idle client dropped; the pool replaces it on next use */
  });
  const executor = new Executor(pool, false, pool);
  return {
    query: (sql, params) => executor.query(sql, params),
    first: (sql, params) => executor.first(sql, params),
    tx: (fn) => executor.tx(fn),
    close: () => pool.end(),
  };
}

/** True when a Postgres error is a unique-constraint violation (optionally on a named constraint). */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; constraint?: unknown };
  return e.code === '23505' && (constraint === undefined || e.constraint === constraint);
}
