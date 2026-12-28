let pg: any = null;
try {
  const mod = await import('pg');
  pg = (mod as any).default ?? mod;
  if (pg?.types) {
    pg.types.setTypeParser(20, (v: string) => Number.parseInt(v, 10));
    pg.types.setTypeParser(1700, (v: string) => Number.parseFloat(v));
  }
} catch {
  // pg driver is optional in isolated mock/unit test environments
}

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

class Executor implements Db {
  private readonly client: pg.Pool | pg.PoolClient;
  private readonly inTx: boolean;
  private readonly pool: pg.Pool;

  constructor(
    client: pg.Pool | pg.PoolClient,
    inTx: boolean,
    pool: pg.Pool,
  ) {
    this.client = client;
    this.inTx = inTx;
    this.pool = pool;
  }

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

export interface ClusteredDatabase extends Database {
  readonly primary: Db;
  readonly replica: Db;
  readonly isClustered: boolean;
}

export interface DatabaseOptions {
  readonly max?: number;
  readonly replicaUrl?: string;
  readonly replicaMax?: number;
  readonly statementTimeoutMs?: number;
  readonly idleTimeoutMs?: number;
}

/** True when a query is strictly read-only and safe to route to read replicas. */
export function isReadOnlyQuery(sql: string): boolean {
  const trimmed = sql.trim().toLowerCase();
  if (!trimmed.startsWith('select ') && !trimmed.startsWith('with ')) return false;
  if (trimmed.includes(' for update') || trimmed.includes(' for share') || trimmed.includes('pg_advisory')) return false;
  return true;
}

export function createDatabase(connectionString: string, opts: DatabaseOptions = {}): ClusteredDatabase {
  if (!pg) throw new Error('PostgreSQL driver (pg) is not available');
  const statementTimeout = opts.statementTimeoutMs ?? 15_000;
  const idleTimeout = opts.idleTimeoutMs ?? 30_000;

  const pool = new pg.Pool({
    connectionString,
    max: opts.max ?? 10,
    idleTimeoutMillis: idleTimeout,
    statement_timeout: statementTimeout,
  });
  pool.on('error', () => {
    /* an idle client dropped; the pool replaces it on next use */
  });
  const primaryExecutor = new Executor(pool, false, pool);

  let replicaPool: pg.Pool | null = null;
  let replicaExecutor = primaryExecutor;
  let isClustered = false;

  if (opts.replicaUrl && opts.replicaUrl !== connectionString) {
    replicaPool = new pg.Pool({
      connectionString: opts.replicaUrl,
      max: opts.replicaMax ?? 20,
      idleTimeoutMillis: idleTimeout,
      statement_timeout: statementTimeout,
    });
    replicaPool.on('error', () => {
      /* idle replica dropped */
    });
    replicaExecutor = new Executor(replicaPool, false, replicaPool);
    isClustered = true;
  }

  return {
    primary: primaryExecutor,
    replica: replicaExecutor,
    isClustered,
    query: (sql, params) => (isReadOnlyQuery(sql) ? replicaExecutor.query(sql, params) : primaryExecutor.query(sql, params)),
    first: (sql, params) => (isReadOnlyQuery(sql) ? replicaExecutor.first(sql, params) : primaryExecutor.first(sql, params)),
    tx: (fn) => primaryExecutor.tx(fn),
    close: async () => {
      await pool.end();
      if (replicaPool) await replicaPool.end();
    },
  };
}

/** True when a Postgres error is a unique-constraint violation (optionally on a named constraint). */
export function isUniqueViolation(error: unknown, constraint?: string): boolean {
  if (typeof error !== 'object' || error === null) return false;
  const e = error as { code?: unknown; constraint?: unknown };
  return e.code === '23505' && (constraint === undefined || e.constraint === constraint);
}
