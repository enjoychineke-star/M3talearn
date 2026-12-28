/**
 * Runs the whole app on this computer: database, API, background worker and website. No Docker needed.
 *
 *   npm run dev        then open http://localhost:5173
 *
 * The database lives in .pgdata/dev and keeps its data between runs. E-mails (password resets) are printed here.
 * Settings such as ANTHROPIC_API_KEY can go in apps/api/.env.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';

const root = fileURLToPath(new URL('..', import.meta.url));
const api = join(root, 'apps', 'api');
const web = join(root, 'apps', 'web');
const data = join(root, '.pgdata');
const WEB = 'http://localhost:5173';
const DB_PORT = 54330;
if (existsSync(join(api, '.env'))) process.loadEnvFile(join(api, '.env'));

mkdirSync(data, { recursive: true });
// Encrypts two-factor secrets. Made once per computer; .pgdata is never committed.
const secretFile = join(data, 'dev-secret');
if (!existsSync(secretFile)) writeFileSync(secretFile, randomBytes(32).toString('base64url'), { mode: 0o600 });

const postgres = new EmbeddedPostgres({
  databaseDir: join(data, 'dev'),
  user: 'postgres',
  password: 'postgres',
  port: DB_PORT,
  persistent: true,
  initdbFlags: ['--encoding=UTF8', '--locale=C', '--no-sync'],
  postgresFlags: ['-c', 'listen_addresses=127.0.0.1'],
  onLog: () => undefined,
  onError: (e) => {
    if (/FATAL|PANIC/.test(String(e))) console.error(String(e));
  },
});

const children = [];
let stopping = false;
async function stop(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  await postgres.stop().catch(() => undefined);
  process.exit(code);
}
process.on('SIGINT', () => void stop(0));
process.on('SIGTERM', () => void stop(0));

function run(name, cwd, args, env) {
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
  const print = (chunk) => {
    for (const line of String(chunk).split('\n')) if (line.trim()) console.log(`[${name}] ${line}`);
  };
  child.stdout.on('data', print);
  child.stderr.on('data', print);
  child.on('exit', (code) => {
    if (stopping) return;
    console.error(`[${name}] stopped (${code}). Closing the rest.`);
    void stop(1);
  });
  children.push(child);
}

try {
  if (!existsSync(join(data, 'dev', 'PG_VERSION'))) {
    console.log('Preparing the database. This happens once and can take a few minutes.');
    await postgres.initialise();
  }
  await postgres.start();
  const client = postgres.getPgClient();
  await client.connect();
  const found = await client.query("SELECT 1 FROM pg_database WHERE datname = 'm3ta'");
  await client.end();
  if (found.rowCount === 0) await postgres.createDatabase('m3ta');
} catch (error) {
  console.error('The database did not start. Is another copy of "npm run dev" still running?', error ?? '');
  await stop(1);
}

const env = {
  NODE_ENV: 'development',
  PORT: '3000',
  DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/m3ta`,
  APP_SECRET: readFileSync(secretFile, 'utf8'),
  ALLOWED_ORIGINS: `${WEB},http://localhost:3000`,
  PUBLIC_URL: WEB,
  // The built website, when there is one, is also served by the API at port 3000, exactly as when deployed.
  ...(existsSync(join(web, 'dist', 'index.html')) ? { FRONTEND_DIR: join(web, 'dist') } : { FRONTEND_DIR: undefined }),
};
run('api', api, ['--import', 'tsx', 'src/server.ts'], env);
run('worker', api, ['--import', 'tsx', 'src/worker.ts'], env);
run('web', web, [join(root, 'node_modules', 'vite', 'bin', 'vite.js')], { API_URL: 'http://localhost:3000' });
console.log(`\nM3taLearn is starting. Open ${WEB}\nPress Ctrl+C to stop.\n`);
