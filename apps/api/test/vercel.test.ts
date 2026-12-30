import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { createHandler } from '../src/serverless.js';
import { PERMISSIONS, POLICY } from '../src/platform/frontend.js';
import { vercelConfig } from '../src/platform/vercel-config.js';
import { ORIGIN, PASSWORD, startWorld, uniqueEmail, type TestWorld } from './helpers.js';

const CRON = 'cron-secret-cron-secret';

describe('running without a worker process', () => {
  let w: TestWorld;
  let server: Server;
  let base = '';
  const later: Array<Promise<unknown>> = [];
  /** For each piece of background work: had the answer already been sent when the machine was asked to stay awake? */
  const askedTooLate: boolean[] = [];
  let current: ServerResponse;
  const post = (path: string, body: unknown) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', origin: ORIGIN }, body: JSON.stringify(body) });

  before(async () => {
    w = await startWorld({ SMTP_URL: 'smtp://127.0.0.1:1' });
    const handler = createHandler({ platform: w.platform, db: w.db, cronSecret: CRON, later: (work) => { later.push(work); askedTooLate.push(current.writableEnded); } });
    server = createServer((request, response) => { current = response; void handler(request, response); });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await Promise.all(later);
    await w.close();
  });

  it('sends the e-mail right after the request that caused it', async () => {
    const email = uniqueEmail('vercel');
    assert.equal((await post('/api/auth/register', { name: 'Ada Obi', email, password: PASSWORD })).status, 201);
    await post('/api/auth/password/forgot', { email });
    await new Promise((resolve) => setTimeout(resolve, 100));
    await Promise.all(later);
    assert.deepEqual(w.mail.sent.filter((m) => m.to === email).map((m) => m.subject.replace(/^\d{6}/, 'N')), ['N is your M3taLearn code', 'Reset your M3taLearn password']);
  });

  it('asks to stay awake before the answer is sent, because the machine sleeps right after it', async () => {
    askedTooLate.length = 0;
    await post('/api/auth/password/forgot', { email: uniqueEmail('awake') });
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.deepEqual(askedTooLate, [false]);
  });

  it('runs the daily work only for the timer that knows the secret', async () => {
    const daily = (authorization?: string) => fetch(`${base}/api/cron/daily`, { headers: authorization ? { authorization } : {} });
    await w.db.query(`INSERT INTO jobs (type, payload, status, finished_at) VALUES ('old', '{}', 'done', now() - interval '20 days')`);
    const old = async () => (await w.db.query(`SELECT 1 FROM jobs WHERE type = 'old'`)).length;
    assert.equal((await daily()).status, 404);
    assert.equal((await daily('Bearer wrong')).status, 404);
    assert.equal(await old(), 1);
    assert.equal((await daily(`Bearer ${CRON}`)).status, 204);
    assert.equal(await old(), 0);
  });
});

describe('settings on Vercel', () => {
  const env = { VERCEL_ENV: 'production', VERCEL_URL: 'm3ta-learn-abc.vercel.app', VERCEL_PROJECT_PRODUCTION_URL: 'm3ta-learn.vercel.app', APP_SECRET: 'x'.repeat(40), SMTP_URL: 'smtps://a:b@mail.test:465', DATABASE_URL: 'postgres://pooled', DATABASE_URL_UNPOOLED: 'postgres://direct' };

  it('puts the live address in e-mails, whatever address this version has', () => {
    const config = vercelConfig(env);
    assert.equal(config.publicUrl, 'https://m3ta-learn.vercel.app');
    assert.deepEqual(config.allowedOrigins, ['https://m3ta-learn.vercel.app', 'https://m3ta-learn-abc.vercel.app']);
    assert.deepEqual([config.databaseUrl, config.secureCookies, config.trustProxy], ['postgres://direct', true, true]);
    assert.equal(vercelConfig({ ...env, PUBLIC_URL: 'https://m3talearn.com' }).publicUrl, 'https://m3talearn.com');
  });

  it('refuses to start without a way to send e-mail', () => {
    assert.throws(() => vercelConfig({ ...env, SMTP_URL: '' }), /SMTP_URL/);
  });

  it('gives the pages the same security headers as our own server', () => {
    const file = JSON.parse(readFileSync(new URL('../../../vercel.json', import.meta.url), 'utf8')) as { headers: Array<{ headers: Array<{ key: string; value: string }> }> };
    const headers = new Map(file.headers[0]?.headers.map((h) => [h.key, h.value]));
    assert.equal(headers.get('Content-Security-Policy'), POLICY);
    assert.equal(headers.get('Permissions-Policy'), PERMISSIONS);
  });
});
