import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { describeDevice } from '../src/modules/auth/device.js';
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
const subjects = (w: TestWorld, email: string): string[] => w.mail.sent.filter((m) => m.to === email).map((m) => m.subject);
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
    await w.runner.drain();
    assert.deepEqual(subjects(w, email), [`${code} is your M3taLearn code`, 'Welcome to M3taLearn'], 'one code, then one welcome');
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

  it('e-mails the owner about each sign-in, but not about a wrong password', async () => {
    const { client, email } = await signUp(w);
    const login = (password: string) => client.req('POST', '/api/auth/login', { email, password, remember: false }, { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36' });
    const notices = async () => {
      await w.runner.drain();
      return w.mail.sent.filter((m) => m.to === email && m.subject === 'New sign-in to your M3taLearn account');
    };
    assert.equal((await login(PASSWORD)).status, 200);
    assert.equal((await notices()).length, 0, 'the address is not confirmed yet, so it may be a stranger\'s');
    assert.equal((await verify(client, await codeFor(w, email))).status, 204);
    assert.equal((await login('Not-The-Password-1')).status, 401);
    assert.equal((await notices()).length, 0);
    assert.equal((await login(PASSWORD)).status, 200);
    const [notice, ...more] = await notices();
    assert.equal(more.length, 0);
    assert.match(notice?.text ?? '', /When: \d+ \w+ \d{4}, \d\d:\d\d \(Nigerian time\)\nDevice: Chrome on Windows\n/);
    assert.match(notice?.text ?? '', /http:\/\/localhost:3000\/forgot/);
  });

  it('names a device without repeating what the browser sent', () => {
    assert.equal(describeDevice('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'), 'Safari on iPhone');
    assert.equal(describeDevice('Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36'), 'Chrome on Android');
    assert.equal(describeDevice('Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Safari/537.36 Edg/143.0'), 'Edge on Windows');
    for (const odd of [null, '', 'visit http://evil.test now']) assert.equal(describeDevice(odd), 'Unknown device');
  });

  it('counts a password reset as proof', async () => {
    const { client, email } = await signUp(w);
    assert.equal((await client.post('/api/auth/password/forgot', { email })).body['sending'], true);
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
