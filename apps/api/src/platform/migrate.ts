import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './db.js';

/**
 * Applies SQL migrations. Each module owns src/modules/<name>/migrations/NNN_description.sql and the platform owns
 * src/platform/migrations. A migration runs once, in its own transaction, and is recorded with a checksum:
 * editing an applied migration is an error (write a new one instead).
 *
 * Modules never reference each other's tables (no cross-module foreign keys), so applying module folders in
 * alphabetical order is safe and a module could later move to its own database without a schema change.
 */
const here = dirname(fileURLToPath(import.meta.url));

interface Migration {
  readonly owner: string;
  readonly name: string;
  readonly sql: string;
  readonly checksum: string;
}

export function discoverMigrations(srcRoot: string = join(here, '..')): Migration[] {
  const owners: Array<{ owner: string; dir: string }> = [{ owner: 'platform', dir: join(srcRoot, 'platform', 'migrations') }];
  const modulesDir = join(srcRoot, 'modules');
  for (const name of readdirSync(modulesDir).sort()) {
    const dir = join(modulesDir, name, 'migrations');
    try {
      if (statSync(dir).isDirectory()) owners.push({ owner: name, dir });
    } catch {
      /* a module without migrations is fine */
    }
  }
  const found: Migration[] = [];
  for (const { owner, dir } of owners) {
    for (const file of readdirSync(dir).filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f)).sort()) {
      const sql = readFileSync(join(dir, file), 'utf8');
      found.push({ owner, name: file, sql, checksum: createHash('sha256').update(sql).digest('hex') });
    }
  }
  return found;
}

export async function migrate(db: Db, srcRoot?: string): Promise<string[]> {
  // One migrator at a time, even when several app instances start together. The lock comes before anything is created.
  return db.tx(async (tx) => {
    await tx.query('SELECT pg_advisory_xact_lock(7243001)');
    await tx.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      owner text NOT NULL, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (owner, name))`);
    const applied = new Map((await tx.query<{ owner: string; name: string; checksum: string }>('SELECT owner, name, checksum FROM schema_migrations')).map((r) => [`${r.owner}/${r.name}`, r.checksum]));
    const ran: string[] = [];
    for (const m of discoverMigrations(srcRoot)) {
      const key = `${m.owner}/${m.name}`;
      const previous = applied.get(key);
      if (previous !== undefined) {
        if (previous !== m.checksum) throw new Error(`Migration ${key} was changed after it was applied. Add a new migration instead.`);
        continue;
      }
      await tx.query(m.sql);
      await tx.query('INSERT INTO schema_migrations (owner, name, checksum) VALUES ($1, $2, $3)', [m.owner, m.name, m.checksum]);
      ran.push(key);
    }
    return ran;
  });
}
