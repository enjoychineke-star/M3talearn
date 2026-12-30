import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { loadConfig } from '../src/platform/config.js';
import { enqueue, JobRunner } from '../src/platform/jobs.js';
import { silentLogger } from '../src/platform/logger.js';
import { createDatabase } from '../src/platform/db.js';
import { discoverMigrations, migrate } from '../src/platform/migrate.js';
import { RateLimiter } from '../src/platform/rate-limit.js';
import { startWorld, TEST_DB_URL, type TestWorld } from './helpers.js';
import pg from 'pg';

let w: TestWorld;
before(async () => {
  w = await startWorld();
});
after(async () => w.close());

describe('a brand-new database', () => {
  it('can be set up by the API and the worker at the same moment', async () => {
    const name = `m3ta_first_start_${process.pid}`;
    await w.db.query(`CREATE DATABASE ${name}`);
    const url = new URL(TEST_DB_URL);
    url.pathname = `/${name}`;
    const starters = Array.from({ length: 4 }, () => createDatabase(url.href, { max: 1 }));
    try {
      await Promise.all(starters.map((db) => db.query('SELECT 1')));
      const ran = await Promise.all(starters.map((db) => migrate(db)));
      assert.equal(ran.filter((r) => r.length > 0).length, 1, 'only one of them does the work');
    } finally {
      await Promise.all(starters.map((db) => db.close()));
      // Postgres first saves what every other test file wrote, which can outlast the app's own time limit for a query.
      const cleaner = new pg.Client({ connectionString: TEST_DB_URL });
      await cleaner.connect();
      await cleaner.query(`DROP DATABASE ${name}`).finally(() => cleaner.end());
    }
  });
});

describe('job queue', () => {
  it('runs a job once, wipes its payload, and marks it done', async () => {
    const runner = new JobRunner(w.db, silentLogger);
    const seen: unknown[] = [];
    runner.handle('t.ok', async (payload) => void seen.push(payload));
    const id = await enqueue(w.db, 't.ok', { secret: 'one-time-link' });
    assert.equal(await runner.drain(), 1);
    assert.deepEqual(seen, [{ secret: 'one-time-link' }]);
    const row = await w.db.first<{ status: string; payload: object }>('SELECT status, payload FROM jobs WHERE id = $1', [id]);
    assert.equal(row?.status, 'done');
    assert.deepEqual(row?.payload, {});
  });

  it('retries a failing job with back-off, then gives up', async () => {
    const runner = new JobRunner(w.db, silentLogger);
    let calls = 0;
    runner.handle('t.fail', async () => {
      calls += 1;
      throw new Error('mail server down');
    });
    const id = await enqueue(w.db, 't.fail', {}, { maxAttempts: 3 });
    assert.equal(await runner.drain(), 1, 'first try');
    let row = await w.db.first<{ status: string; attempts: number; last_error: string; wait: number }>(`SELECT status, attempts, last_error, EXTRACT(EPOCH FROM (run_at - now()))::int AS wait FROM jobs WHERE id = $1`, [id]);
    assert.equal(row?.status, 'queued');
    assert.equal(row?.attempts, 1);
    assert.equal(row?.last_error, 'mail server down');
    assert.ok((row?.wait ?? 0) > 20 && (row?.wait ?? 0) <= 30, 'waits about 30 seconds');
    assert.equal(await runner.drain(), 0, 'not retried before its time');
    for (let i = 0; i < 2; i++) {
      await w.db.query(`UPDATE jobs SET run_at = now() WHERE id = $1`, [id]);
      await runner.drain();
    }
    row = await w.db.first(`SELECT status, attempts, last_error, 0 AS wait FROM jobs WHERE id = $1`, [id]);
    assert.equal(row?.status, 'failed');
    assert.equal(row?.attempts, 3);
    assert.equal(calls, 3);
  });

  it('fails a job nobody handles instead of losing it silently', async () => {
    const runner = new JobRunner(w.db, silentLogger);
    const id = await enqueue(w.db, 't.unknown', {}, { maxAttempts: 1 });
    await runner.drain();
    const row = await w.db.first<{ status: string; last_error: string }>('SELECT status, last_error FROM jobs WHERE id = $1', [id]);
    assert.equal(row?.status, 'failed');
    assert.match(row?.last_error ?? '', /No handler/);
  });

  it('two workers never run the same job', async () => {
    const seen: string[] = [];
    const make = () => {
      const r = new JobRunner(w.db, silentLogger);
      r.handle('t.many', async (p) => {
        await new Promise((resolve) => setTimeout(resolve, 5));
        seen.push((p as { n: string }).n);
      });
      return r;
    };
    for (let i = 0; i < 30; i++) await enqueue(w.db, 't.many', { n: String(i) });
    await Promise.all([make().drain(), make().drain(), make().drain()]);
    assert.equal(seen.length, 30);
    assert.equal(new Set(seen).size, 30);
  });

  it('takes back a job whose worker died mid-run', async () => {
    const runner = new JobRunner(w.db, silentLogger);
    const seen: unknown[] = [];
    runner.handle('t.stuck', async (p) => void seen.push(p));
    const id = await enqueue(w.db, 't.stuck', { ok: true });
    await w.db.query(`UPDATE jobs SET status = 'running', attempts = 1, locked_at = now() - interval '11 minutes' WHERE id = $1`, [id]);
    await runner.drain();
    assert.deepEqual(seen, [{ ok: true }]);
  });

  it('only sends a queued e-mail if the surrounding transaction commits', async () => {
    const before = (await w.db.first<{ n: number }>(`SELECT count(*) AS n FROM jobs WHERE type = 'email.send'`))?.n ?? 0;
    await assert.rejects(
      w.db.tx(async (tx) => {
        await enqueue(tx, 'email.send', { to: 'a@b.co', subject: 's', text: 't' });
        throw new Error('the change failed');
      }),
    );
    const after = (await w.db.first<{ n: number }>(`SELECT count(*) AS n FROM jobs WHERE type = 'email.send'`))?.n ?? 0;
    assert.equal(after, before);
  });
});

describe('rate limiter', () => {
  it('allows the limit, then blocks with a retry time', async () => {
    const rl = new RateLimiter(w.db);
    for (let i = 0; i < 3; i++) assert.equal((await rl.hit('t:a', 3, 60)).allowed, true);
    const blocked = await rl.hit('t:a', 3, 60);
    assert.equal(blocked.allowed, false);
    assert.ok(blocked.retryAfterSec >= 1 && blocked.retryAfterSec <= 60);
  });

  it('forgets old events and buckets are independent', async () => {
    const rl = new RateLimiter(w.db);
    await rl.hit('t:b', 1, 60);
    assert.equal((await rl.hit('t:b', 1, 60)).allowed, false);
    assert.equal((await rl.hit('t:c', 1, 60)).allowed, true);
    await w.db.query(`UPDATE rate_events SET at = now() - interval '2 minutes' WHERE bucket = 't:b'`);
    assert.equal((await rl.hit('t:b', 1, 60)).allowed, true);
  });

  it('holds the limit under concurrent requests', async () => {
    const rl = new RateLimiter(w.db);
    const results = await Promise.all(Array.from({ length: 25 }, () => rl.hit('t:race', 5, 60)));
    assert.equal(results.filter((r) => r.allowed).length, 5);
  });

  it('check does not count, record does, clear resets', async () => {
    const rl = new RateLimiter(w.db);
    for (let i = 0; i < 5; i++) assert.equal((await rl.check('t:d', 2, 60)).allowed, true);
    await rl.record('t:d');
    await rl.record('t:d');
    assert.equal((await rl.check('t:d', 2, 60)).allowed, false);
    await rl.clear('t:d');
    assert.equal((await rl.check('t:d', 2, 60)).allowed, true);
  });
});

describe('migrations', () => {
  it('applies once and is a no-op the second time', async () => {
    assert.deepEqual(await migrate(w.db), []);
    const found = discoverMigrations();
    const applied = (await w.db.first<{ n: number }>('SELECT count(*) AS n FROM schema_migrations'))?.n;
    assert.equal(applied, found.length);
  });

  it('refuses to start if an applied migration was edited', async () => {
    await w.db.query(`UPDATE schema_migrations SET checksum = 'tampered' WHERE owner = 'auth' AND name = '001_auth.sql'`);
    await assert.rejects(migrate(w.db), /was changed after it was applied/);
    const real = discoverMigrations().find((m) => m.owner === 'auth');
    await w.db.query(`UPDATE schema_migrations SET checksum = $1 WHERE owner = 'auth' AND name = '001_auth.sql'`, [real?.checksum]);
  });

  it('enforces the database-level rules the code relies on', async () => {
    await assert.rejects(w.db.query(`INSERT INTO users (email, name, role, password_hash) VALUES ('Mixed@Case.com', 'x', 'student', 'h')`), /users_email_lower/);
    await assert.rejects(w.db.query(`INSERT INTO users (email, name, role, password_hash) VALUES ('a@b.co', 'x', 'superuser', 'h')`), /check/);
    await assert.rejects(w.db.query(`INSERT INTO classes (teacher_id, name, subject, code) VALUES (gen_random_uuid(), 'n', 's', 'AAAA0000')`), /classes_code_check/);
    await assert.rejects(w.db.query(`INSERT INTO student_confidence (user_id, confidence) VALUES (gen_random_uuid(), 140)`), /check/);
  });
});

describe('configuration', () => {
  const base = { DATABASE_URL: TEST_DB_URL, APP_SECRET: 'x'.repeat(40) };
  it('refuses to start with a missing or short secret', () => {
    assert.throws(() => loadConfig({ DATABASE_URL: TEST_DB_URL }), /APP_SECRET/);
    assert.throws(() => loadConfig({ ...base, APP_SECRET: 'short' }), /at least 32/);
  });
  it('is strict in production', () => {
    assert.throws(() => loadConfig({ ...base, NODE_ENV: 'production', ALLOWED_ORIGINS: 'http://school.example' }), /https/);
    assert.throws(() => loadConfig({ ...base, NODE_ENV: 'production', APP_SECRET: 'change-me-to-a-long-random-string-0000', ALLOWED_ORIGINS: 'https://school.example' }), /example value/);
    const ok = loadConfig({ ...base, NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://school.example' });
    assert.equal(ok.secureCookies, true);
  });
  it('rejects origins with paths', () => {
    assert.throws(() => loadConfig({ ...base, ALLOWED_ORIGINS: 'https://school.example/app' }), /bad entry/);
  });
});
