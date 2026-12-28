/**
 * Runs the whole test suite against a real, private Postgres. No Docker or installed database needed.
 * Every test file empties its database first, so files only run side by side when each lane has its own database.
 *
 *   npm test                      everything
 *   npm test -- auth quizzes      only files whose name contains one of these words
 */
import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const root = fileURLToPath(new URL('..', import.meta.url));
const words = process.argv.slice(2);
const files = readdirSync(join(root, 'test')).filter((f) => f.endsWith('.test.ts') && (words.length === 0 || words.some((w) => f.includes(w))));
if (files.length === 0) {
  console.error('No test files match.');
  process.exit(1);
}
const lanes = Math.min(files.length, Math.max(1, Math.min(4, Math.floor(availableParallelism() / 2))));
const port = Number(process.env['TEST_DB_PORT'] ?? 54329);
// Creating a database server from nothing takes minutes on a slow disk, so the empty server is kept between runs.
// Only this script uses it, and every test file wipes its database before it starts.
const dataDir = join(root, '..', '..', '.pgdata', 'test');
const postgres = new EmbeddedPostgres({
  databaseDir: dataDir,
  user: 'postgres',
  password: 'postgres',
  port,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
  // Safe only because nothing in this database matters.
  postgresFlags: ['-c', 'fsync=off', '-c', 'synchronous_commit=off', '-c', 'full_page_writes=off'],
  onLog: () => undefined,
  onError: (e) => {
    if (/FATAL|PANIC/.test(String(e))) console.error(String(e));
  },
});

/** @param {string} file @param {number} lane @returns {Promise<{ file: string, code: number, out: string, ms: number }>} */
const run = (file, lane) =>
  new Promise((done) => {
    const started = Date.now();
    const child = spawn(process.execPath, ['--import', 'tsx', '--test', '--test-reporter=spec', join('test', file)], {
      cwd: root,
      env: { ...process.env, TEST_DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${port}/m3ta_test_${lane}` },
    });
    let out = '';
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (out += d));
    child.on('close', (code) => done({ file, code: code ?? 1, out, ms: Date.now() - started }));
  });

let failed = 0;
let passed = 0;
try {
  if (!existsSync(join(dataDir, 'PG_VERSION'))) await postgres.initialise();
  await postgres.start();
  const client = postgres.getPgClient();
  await client.connect();
  const have = new Set((await client.query('SELECT datname FROM pg_database')).rows.map((r) => r.datname));
  await client.end();
  for (let lane = 0; lane < lanes; lane++) if (!have.has(`m3ta_test_${lane}`)) await postgres.createDatabase(`m3ta_test_${lane}`);
  const queue = [...files];
  await Promise.all(
    Array.from({ length: lanes }, async (_, lane) => {
      for (let file = queue.shift(); file; file = queue.shift()) {
        const r = await run(file, lane);
        const count = Number(/ℹ pass (\d+)/.exec(r.out)?.[1] ?? 0);
        const bad = Number(/ℹ fail (\d+)/.exec(r.out)?.[1] ?? 0);
        passed += count;
        if (r.code !== 0) failed += Math.max(1, bad);
        console.log(`${r.code === 0 ? 'PASS' : 'FAIL'}  ${r.file}  ${count} passed${bad ? `, ${bad} failed` : ''}  ${(r.ms / 1000).toFixed(1)}s`);
        if (r.code !== 0) console.log(r.out.slice(r.out.indexOf('failing tests:')));
      }
    }),
  );
} finally {
  await postgres.stop().catch(() => undefined);
}
console.log(`\n${passed} passed, ${failed} failed, ${files.length} files`);
process.exit(failed === 0 ? 0 : 1);
