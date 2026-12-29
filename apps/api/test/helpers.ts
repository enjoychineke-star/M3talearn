import type { FastifyInstance } from 'fastify';
import pg from 'pg';
import { buildApp, type Platform } from '../src/app.js';
import type { QuestionWriter } from '../src/modules/authoring/index.js';
import type { CardWriter } from '../src/modules/flashcards/index.js';
import type { PaymentGateway } from '../src/modules/payments/index.js';
import type { TutorModel } from '../src/modules/tutor/index.js';
import { MemoryMail } from '../src/modules/notifications/index.js';
import { loadConfig, type Config } from '../src/platform/config.js';
import { createDatabase, type Database } from '../src/platform/db.js';
import { JobRunner } from '../src/platform/jobs.js';
import { migrate } from '../src/platform/migrate.js';

export const TEST_DB_URL = process.env['TEST_DATABASE_URL'] ?? 'postgres://postgres@127.0.0.1:54329/m3ta_test';
export const ORIGIN = 'http://localhost:3000';
export const PASSWORD = 'Correct-Horse-9';

export function testConfig(overrides: NodeJS.ProcessEnv = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL: TEST_DB_URL,
    APP_SECRET: 'test-secret-test-secret-test-secret-123',
    ALLOWED_ORIGINS: ORIGIN,
    PUBLIC_URL: ORIGIN,
    LOG_LEVEL: 'silent',
    ...overrides,
  });
}

/** Empties the test database completely and applies every migration. */
export async function freshDatabase(): Promise<void> {
  const client = new pg.Client({ connectionString: TEST_DB_URL });
  await client.connect();
  await client.query('DROP SCHEMA public CASCADE; CREATE SCHEMA public;');
  await client.end();
  const db = createDatabase(TEST_DB_URL, { max: 1 });
  await migrate(db);
  await db.close();
}

export interface TestWorld {
  readonly platform: Platform;
  readonly app: FastifyInstance;
  readonly db: Database;
  readonly mail: MemoryMail;
  readonly runner: JobRunner;
  readonly config: Config;
  /** Sets the clock the auth module uses for one-time codes. */
  setNow(ms: number | undefined): void;
  close(): Promise<void>;
}

export async function startWorld(overrides: NodeJS.ProcessEnv = {}, options: { tutorModel?: TutorModel; questionWriter?: QuestionWriter; cardWriter?: CardWriter; paymentGateway?: PaymentGateway } = {}): Promise<TestWorld> {
  await freshDatabase();
  const config = testConfig(overrides);
  const db = createDatabase(config.databaseUrl, { max: 8 });
  const mail = new MemoryMail();
  let now: number | undefined;
  const platform = await buildApp({ config, db, mail, now: () => now ?? Date.now(), ...(options.tutorModel ? { tutorModel: options.tutorModel } : {}), ...(options.questionWriter ? { questionWriter: options.questionWriter } : {}), ...(options.cardWriter ? { cardWriter: options.cardWriter } : {}), ...(options.paymentGateway ? { paymentGateway: options.paymentGateway } : {}) });
  const runner = new JobRunner(db, platform.app.log);
  platform.registerWorker(runner);
  await platform.app.ready();
  return {
    platform,
    app: platform.app,
    db,
    mail,
    runner,
    config,
    setNow: (ms) => {
      now = ms;
    },
    close: async () => {
      await platform.app.close();
      await db.close();
    },
  };
}

export interface Reply {
  readonly status: number;
  readonly body: Record<string, unknown>;
  readonly headers: Record<string, string | string[] | number | undefined>;
  readonly setCookie: string[];
}

/** A tiny browser: keeps cookies between calls, sends an Origin like a real page would. */
export class Client {
  readonly cookies = new Map<string, string>();

  constructor(
    private readonly app: FastifyInstance,
    readonly ip = '10.1.0.1',
    private readonly origin: string | null = ORIGIN,
  ) {}

  async req(method: 'GET' | 'POST' | 'PUT' | 'DELETE', url: string, body?: unknown, extra: Record<string, string> = {}): Promise<Reply> {
    const headers: Record<string, string> = { ...extra };
    if (this.origin !== null && method !== 'GET') headers['origin'] = this.origin;
    if (this.cookies.size > 0) headers['cookie'] = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
    const response = await this.app.inject({
      method,
      url,
      remoteAddress: this.ip,
      headers,
      ...(body !== undefined ? { payload: body as object } : {}),
    });
    const setCookie = ([] as string[]).concat((response.headers['set-cookie'] as string | string[] | undefined) ?? []);
    for (const line of setCookie) {
      const [pair] = line.split(';');
      const eq = (pair ?? '').indexOf('=');
      if (eq < 0) continue;
      const name = (pair ?? '').slice(0, eq);
      const value = (pair ?? '').slice(eq + 1);
      if (value === '' || /max-age=0/i.test(line) || /expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = response.body ? (JSON.parse(response.body) as Record<string, unknown>) : {};
    } catch {
      parsed = {};
    }
    return { status: response.statusCode, body: parsed, headers: response.headers, setCookie };
  }

  get = (url: string) => this.req('GET', url);
  post = (url: string, body: unknown = {}) => this.req('POST', url, body);
  put = (url: string, body: unknown = {}) => this.req('PUT', url, body);
  del = (url: string) => this.req('DELETE', url);
  delete = (url: string) => this.req('DELETE', url);
}

let counter = 0;
export const uniqueEmail = (prefix: string): string => `${prefix}.${++counter}@school.test`;

/** Makes an account (any role) straight through the auth module, then signs in through the real endpoint. */
export async function signedIn(world: TestWorld, role: 'student' | 'teacher' | 'admin', name = `${role} ${counter + 1}`, ip?: string): Promise<{ client: Client; id: string; email: string }> {
  const email = uniqueEmail(role);
  const user = await world.platform.auth.createUser({ email, name, role, password: PASSWORD });
  const client = new Client(world.app, ip ?? `10.2.${Math.floor(counter / 250)}.${(counter % 250) + 1}`);
  const res = await client.post('/api/auth/login', { email, password: PASSWORD, remember: false });
  if (res.status !== 200) throw new Error(`test sign-in failed: ${res.status} ${JSON.stringify(res.body)}`);
  return { client, id: user.id, email };
}

export interface Streamed {
  readonly status: number;
  readonly contentType: string;
  /** The parsed lines of an NDJSON answer (empty for an error status). */
  readonly events: Array<Record<string, unknown>>;
  /** The JSON body of an error response. */
  readonly error: { code?: string; message?: string };
}

/** Asks the tutor a question the way the browser does and returns the whole streamed answer. */
export async function ask(world: TestWorld, client: Client, message: unknown, conversationId = 'a'.repeat(32), mistake?: unknown, photo?: unknown): Promise<Streamed> {
  const headers: Record<string, string> = { origin: ORIGIN, cookie: [...client.cookies].map(([k, v]) => `${k}=${v}`).join('; ') };
  const response = await world.app.inject({ method: 'POST', url: '/api/tutor/messages', headers, remoteAddress: client.ip, payload: { conversationId, message, ...(mistake === undefined ? {} : { mistake }), ...(photo === undefined ? {} : { photo }) } });
  const contentType = String(response.headers['content-type'] ?? '');
  if (!contentType.startsWith('application/x-ndjson')) {
    let error: Streamed['error'] = {};
    try {
      error = (JSON.parse(response.body) as { error?: Streamed['error'] }).error ?? {};
    } catch {
      error = {};
    }
    return { status: response.statusCode, contentType, events: [], error };
  }
  const events = response.body.split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l) as Record<string, unknown>);
  return { status: response.statusCode, contentType, events, error: {} };
}
