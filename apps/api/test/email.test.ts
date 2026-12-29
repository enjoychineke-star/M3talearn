import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { Client, PASSWORD, signedIn, startWorld, uniqueEmail, type TestWorld } from './helpers.js';

let ip = 0;
async function signUp(w: TestWorld): Promise<{ client: Client; email: string }> {
  const client = new Client(w.app, `10.60.0.${++ip}`);
  const email = uniqueEmail('verify');
  assert.equal((await client.post('/api/auth/register', { name: 'Ada Obi', email, password: PASSWORD })).status, 201);
  return { client, email };
}
async function codeFor(w: TestWorld, email: string): Promise<string> {
  await w.runner.drain();
  const mail = w.mail.sent.filter((m) => m.to === email).at(-1);
  return /^\d{6}$/m.exec(mail?.text ?? '')?.[0] ?? '';
}
const wrong = (code: string): string => (code === '111111' ? '222222' : '111111');
const verify = (c: Client, code: string) => c.post('/api/auth/email/verify', { code });

describe('e-mail verification with a mail server', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld({ SMTP_URL: 'smtp://127.0.0.1:1' });
  });
  after(async () => w.close());

  it('keeps every page closed until the code from the e-mail is typed in', async () => {
    const { client, email } = await signUp(w);
    const me = await client.get('/api/me');
    assert.deepEqual([me.body['emailVerified'], me.body['emailRequired']], [false, true]);
    const blocked = await client.get('/api/quizzes/topics');
    assert.equal(blocked.status, 403);
    assert.equal((blocked.body['error'] as { code: string }).code, 'email_unverified');
    assert.equal((await client.put('/api/me/level', { level: 'ss1' })).status, 403);

    const code = await codeFor(w, email);
    assert.match(code, /^\d{6}$/);
    assert.equal((await verify(client, wrong(code))).status, 422);
    assert.equal((await verify(client, 'abc')).status, 422);
    assert.equal((await verify(client, code)).status, 204);
    assert.equal((await client.get('/api/me')).body['emailVerified'], true);
    assert.equal((await client.get('/api/quizzes/topics')).status, 200);
    assert.equal((await verify(client, code)).status, 204, 'pressing twice does no harm');
  });

  it('stores no code, and stops after five wrong tries even with the right one', async () => {
    const { client, email } = await signUp(w);
    const code = await codeFor(w, email);
    const row = await w.db.first<{ code_hash: Buffer }>('SELECT code_hash FROM email_codes c JOIN users u ON u.id = c.user_id WHERE u.email = $1', [email]);
    assert.equal(row?.code_hash.length, 32);
    for (let i = 0; i < 5; i++) assert.equal((await verify(client, wrong(code))).status, 422);
    assert.equal((await verify(client, code)).status, 410);
    assert.equal((await client.post('/api/auth/email/resend')).status, 202);
    assert.equal((await client.post('/api/auth/email/resend')).status, 429);
    const fresh = await codeFor(w, email);
    assert.equal((await verify(client, fresh)).status, 204);
  });

  it('refuses an old code, a late code and another person\'s code', async () => {
    const a = await signUp(w);
    const b = await signUp(w);
    const first = await codeFor(w, a.email);
    if (first !== (await codeFor(w, b.email))) assert.equal((await verify(b.client, first)).status, 422);
    await w.db.query(`UPDATE email_codes SET expires_at = now() - interval '1 minute' WHERE user_id = (SELECT id FROM users WHERE email = $1)`, [a.email]);
    assert.equal((await verify(a.client, first)).status, 410);
    assert.equal((await verify(new Client(w.app, '10.61.0.1'), first)).status, 401);
  });

  it('does not ask people whose account was made for them', async () => {
    const { client } = await signedIn(w, 'teacher');
    assert.equal((await client.get('/api/me')).body['emailVerified'], true);
    assert.equal((await client.get('/api/teacher/classes')).status, 200);
  });

  it('counts a password reset as proof', async () => {
    const { client, email } = await signUp(w);
    await client.post('/api/auth/password/forgot', { email });
    await w.runner.drain();
    const token = /token=([^\s]+)/.exec(w.mail.sent.filter((m) => m.to === email).at(-1)?.text ?? '')?.[1] ?? '';
    assert.equal((await client.post('/api/auth/password/reset', { token: decodeURIComponent(token), password: `${PASSWORD}-new` })).status, 200);
    const again = await client.post('/api/auth/login', { email, password: `${PASSWORD}-new`, remember: false });
    assert.equal(again.status, 200);
    assert.equal((await client.get('/api/quizzes/topics')).status, 200);
  });
});

describe('e-mail verification without a mail server', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  it('asks, but lets the student carry on', async () => {
    const { client, email } = await signUp(w);
    assert.deepEqual([(await client.get('/api/me')).body['emailVerified'], (await client.get('/api/me')).body['emailRequired']], [false, false]);
    assert.equal((await client.get('/api/quizzes/topics')).status, 200);
    assert.equal((await verify(client, await codeFor(w, email))).status, 204);
  });
});
