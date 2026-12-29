import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { codeFor, stepAt } from '../src/modules/auth/totp.js';
import { Client, PASSWORD, signedIn, startWorld, uniqueEmail, type TestWorld } from './helpers.js';

let w: TestWorld;
before(async () => {
  w = await startWorld();
});
after(async () => w.close());

const errorCode = (body: Record<string, unknown>): unknown => (body['error'] as { code?: unknown } | undefined)?.code;

describe('sign up and sign in', () => {
  it('registers a student, sets an httpOnly SameSite cookie, and /me works', async () => {
    const c = new Client(w.app, '10.9.0.1');
    const email = uniqueEmail('new');
    const res = await c.post('/api/auth/register', { name: 'Ngozi Eze', email: email.toUpperCase(), password: PASSWORD, level: 'ss2' });
    assert.equal(res.status, 201);
    assert.equal(res.body['status'], 'authenticated');
    assert.deepEqual(Object.keys(res.body['user'] as object).sort(), ['email', 'emailRequired', 'emailVerified', 'id', 'level', 'mfaEnabled', 'name', 'role']);
    assert.equal((res.body['user'] as { role: string }).role, 'student');
    assert.equal((res.body['user'] as { email: string }).email, email, 'e-mail is stored in lower case');
    const cookie = res.setCookie.find((l) => l.startsWith('m3ta_session='));
    assert.ok(cookie, 'session cookie set');
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    assert.doesNotMatch(cookie, /Max-Age/i, 'a session cookie unless "remember" was asked for');
    const me = await c.get('/api/me');
    assert.equal(me.status, 200);
    assert.equal(me.body['name'], 'Ngozi Eze');
    assert.equal(me.body['role'], 'student');
  });

  it('never stores the raw session token', async () => {
    const { client } = await signedIn(w, 'student');
    const raw = client.cookies.get('m3ta_session') ?? '';
    const rows = await w.db.query<{ token_hash: Buffer }>('SELECT token_hash FROM sessions');
    assert.ok(raw.length >= 40);
    assert.ok(rows.every((r) => !r.token_hash.toString('utf8').includes(raw) && !r.token_hash.toString('base64url').includes(raw)));
  });

  it('refuses duplicate e-mails, short passwords and bad input with 409/422', async () => {
    const email = uniqueEmail('dup');
    const a = await new Client(w.app, '10.9.0.2').post('/api/auth/register', { name: 'Dup One', email, password: PASSWORD, level: 'jss1' });
    assert.equal(a.status, 201);
    const dup = await new Client(w.app, '10.9.0.3').post('/api/auth/register', { name: 'Dup Two', email, password: PASSWORD, level: 'jss1' });
    assert.equal(dup.status, 409);
    const weak = await new Client(w.app, '10.9.0.4').post('/api/auth/register', { name: 'Weak', email: uniqueEmail('weak'), password: 'short', level: 'jss1' });
    assert.equal(weak.status, 422);
    assert.ok((weak.body['error'] as { fields: Record<string, string> }).fields['password']);
    const junk = await new Client(w.app, '10.9.0.5').post('/api/auth/register', { name: '', email: 'nope', password: PASSWORD });
    assert.equal(junk.status, 422);
    const notJson = await w.app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: '10.9.0.6', headers: { 'content-type': 'text/plain', origin: 'http://localhost:3000' }, payload: 'email=a' });
    assert.equal(notJson.statusCode, 415);
  });

  it('gives the same answer for a wrong password and an unknown e-mail', async () => {
    const { email } = await signedIn(w, 'student');
    const wrong = await new Client(w.app, '10.9.1.1').post('/api/auth/login', { email, password: 'Wrong-Password-1', remember: false });
    const unknown = await new Client(w.app, '10.9.1.2').post('/api/auth/login', { email: 'nobody@school.test', password: 'Wrong-Password-1', remember: false });
    assert.equal(wrong.status, 401);
    assert.equal(unknown.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
  });

  it('locks an e-mail for a while after 5 failures, even from other addresses, then recovers on success after the window', async () => {
    const { email } = await signedIn(w, 'student');
    for (let i = 0; i < 5; i++) {
      const r = await new Client(w.app, `10.9.2.${i + 1}`).post('/api/auth/login', { email, password: 'Wrong-Password-1', remember: false });
      assert.equal(r.status, 401);
    }
    const blocked = await new Client(w.app, '10.9.2.99').post('/api/auth/login', { email, password: PASSWORD, remember: false });
    assert.equal(blocked.status, 429);
    assert.ok(Number(blocked.headers['retry-after']) > 0, 'Retry-After tells the browser how long to wait');
    await w.db.query(`DELETE FROM rate_events WHERE bucket = $1`, [`login:fail:${email}`]);
    const ok = await new Client(w.app, '10.9.2.98').post('/api/auth/login', { email, password: PASSWORD, remember: false });
    assert.equal(ok.status, 200);
  });

  it('limits one address to 40 sign-in attempts per 10 minutes', async () => {
    let last = 0;
    for (let i = 0; i < 42; i++) last = (await new Client(w.app, '10.9.3.1').post('/api/auth/login', { email: `x${i}@school.test`, password: 'Wrong-Password-1', remember: false })).status;
    assert.equal(last, 429);
  });

  it('remember me gives the cookie a lifetime', async () => {
    const { email } = await signedIn(w, 'student');
    const res = await new Client(w.app, '10.9.4.1').post('/api/auth/login', { email, password: PASSWORD, remember: true });
    assert.match(res.setCookie.find((l) => l.startsWith('m3ta_session=')) ?? '', /Max-Age=\d+/i);
  });

  it('refuses suspended accounts and kills their sessions', async () => {
    const { client, id, email } = await signedIn(w, 'student');
    assert.equal((await client.get('/api/me')).status, 200);
    await w.db.query(`UPDATE users SET status = 'suspended' WHERE id = $1`, [id]);
    assert.equal((await client.get('/api/me')).status, 401, 'existing session stops working immediately');
    const again = await new Client(w.app, '10.9.5.1').post('/api/auth/login', { email, password: PASSWORD, remember: false });
    assert.equal(again.status, 403);
  });

  it('logout ends the session on the server, not just in the browser', async () => {
    const { client } = await signedIn(w, 'student');
    const stolen = client.cookies.get('m3ta_session') ?? '';
    assert.equal((await client.post('/api/auth/logout')).status, 204);
    assert.equal((await client.get('/api/me')).status, 401);
    const replay = new Client(w.app, '10.9.6.1');
    replay.cookies.set('m3ta_session', stolen);
    assert.equal((await replay.get('/api/me')).status, 401, 'the old cookie value is dead');
  });

  it('expired sessions are rejected', async () => {
    const { client } = await signedIn(w, 'student');
    await w.db.query(`UPDATE sessions SET expires_at = now() - interval '1 second'`);
    assert.equal((await client.get('/api/me')).status, 401);
  });
});

describe('cross-site protection', () => {
  it('blocks state-changing requests from other origins, even with a valid cookie', async () => {
    const { client } = await signedIn(w, 'student');
    const evil = new Client(w.app, '10.9.7.1', 'https://evil.example');
    evil.cookies.set('m3ta_session', client.cookies.get('m3ta_session') ?? '');
    assert.equal((await evil.post('/api/auth/logout')).status, 403);
    assert.equal((await client.get('/api/me')).status, 200, 'the real session is untouched');
  });

  it('blocks a missing Origin when the browser says the request is cross-site', async () => {
    const res = await w.app.inject({ method: 'POST', url: '/api/auth/logout', remoteAddress: '10.9.7.2', headers: { 'sec-fetch-site': 'cross-site' }, payload: {} });
    assert.equal(res.statusCode, 403);
  });

  it('sends security headers and never caches API answers', async () => {
    const res = await w.app.inject({ method: 'GET', url: '/api/health' });
    assert.equal(res.headers['x-content-type-options'], 'nosniff');
    assert.equal(res.headers['x-frame-options'], 'DENY');
    assert.equal(res.headers['cache-control'], 'no-store');
  });

  it('needs a session for protected routes and answers 401, not a redirect', async () => {
    const res = await new Client(w.app, '10.9.7.3').get('/api/me');
    assert.equal(res.status, 401);
    assert.equal(errorCode(res.body), 'unauthorized');
  });
});

describe('two-factor sign-in', () => {
  async function enrolled() {
    const user = await signedIn(w, 'teacher');
    const setup = await user.client.post('/api/auth/2fa/setup');
    assert.equal(setup.status, 200);
    const secret = setup.body['secret'] as string;
    assert.match(setup.body['otpauthUrl'] as string, /^otpauth:\/\/totp\//);
    const enable = await user.client.post('/api/auth/2fa/enable', { code: codeFor(secret, stepAt(Date.now())) });
    assert.equal(enable.status, 200);
    const backupCodes = enable.body['backupCodes'] as string[];
    assert.equal(backupCodes.length, 8);
    assert.ok(backupCodes.every((c) => /^[A-Z0-9]{5}-[A-Z0-9]{5}$/.test(c)));
    return { ...user, secret, backupCodes };
  }

  it('asks for a code after the password, then signs in with a valid one', async () => {
    const t = await enrolled();
    const c = new Client(w.app, '10.9.8.1');
    const login = await c.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    assert.equal(login.status, 200);
    assert.equal(login.body['status'], 'two_factor_required');
    assert.equal(login.setCookie.length, 0, 'no session yet');
    assert.equal((await c.get('/api/me')).status, 401);
    const id = login.body['challengeId'] as string;
    const bad = await c.post('/api/auth/2fa/verify', { challengeId: id, code: '000000', kind: 'totp', trustDevice: false });
    assert.equal(bad.status, 401);
    // Step the clock forward one period so the code differs from the one used to enable two-factor.
    const later = Date.now() + 30_000;
    w.setNow(later);
    const good = await c.post('/api/auth/2fa/verify', { challengeId: id, code: codeFor(t.secret, stepAt(later)), kind: 'totp', trustDevice: false });
    assert.equal(good.status, 200);
    assert.equal(good.body['status'], 'authenticated');
    assert.equal((await c.get('/api/me')).status, 200);
    w.setNow(undefined);
  });

  it('never accepts the same code twice (replay)', async () => {
    const t = await enrolled();
    const later = Date.now() + 60_000;
    w.setNow(later);
    const code = codeFor(t.secret, stepAt(later));
    const first = new Client(w.app, '10.9.8.2');
    const l1 = await first.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    assert.equal((await first.post('/api/auth/2fa/verify', { challengeId: l1.body['challengeId'], code, kind: 'totp', trustDevice: false })).status, 200);
    const second = new Client(w.app, '10.9.8.3');
    const l2 = await second.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    const replay = await second.post('/api/auth/2fa/verify', { challengeId: l2.body['challengeId'], code, kind: 'totp', trustDevice: false });
    assert.equal(replay.status, 401);
    w.setNow(undefined);
  });

  it('backup codes work exactly once', async () => {
    const t = await enrolled();
    const backup = t.backupCodes[0] ?? '';
    const a = new Client(w.app, '10.9.8.4');
    const la = await a.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    const okA = await a.post('/api/auth/2fa/verify', { challengeId: la.body['challengeId'], code: backup.toLowerCase(), kind: 'backup', trustDevice: false });
    assert.equal(okA.status, 200, 'lower case and the dash are forgiven');
    const b = new Client(w.app, '10.9.8.5');
    const lb = await b.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    const again = await b.post('/api/auth/2fa/verify', { challengeId: lb.body['challengeId'], code: backup, kind: 'backup', trustDevice: false });
    assert.equal(again.status, 401);
  });

  it('answers 410 for an expired challenge and after 5 wrong codes', async () => {
    const t = await enrolled();
    const a = new Client(w.app, '10.9.8.6');
    const la = await a.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    await w.db.query(`UPDATE mfa_challenges SET expires_at = now() - interval '1 second'`);
    assert.equal((await a.post('/api/auth/2fa/verify', { challengeId: la.body['challengeId'], code: '123456', kind: 'totp', trustDevice: false })).status, 410);

    const b = new Client(w.app, '10.9.8.7');
    const lb = await b.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    const statuses: number[] = [];
    for (let i = 0; i < 6; i++) statuses.push((await b.post('/api/auth/2fa/verify', { challengeId: lb.body['challengeId'], code: '000000', kind: 'totp', trustDevice: false })).status);
    assert.deepEqual(statuses, [401, 401, 401, 401, 401, 410]);
  });

  it('a trusted device skips the code next time, and turning two-factor off removes the trust', async () => {
    const t = await enrolled();
    const later = Date.now() + 120_000;
    w.setNow(later);
    const c = new Client(w.app, '10.9.8.8');
    const l = await c.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    const v = await c.post('/api/auth/2fa/verify', { challengeId: l.body['challengeId'], code: codeFor(t.secret, stepAt(later)), kind: 'totp', trustDevice: true });
    assert.equal(v.status, 200);
    assert.ok(c.cookies.get('m3ta_trust'));
    await c.post('/api/auth/logout');
    const again = await c.post('/api/auth/login', { email: t.email, password: PASSWORD, remember: false });
    assert.equal(again.body['status'], 'authenticated', 'no code on a trusted browser');

    const evenLater = later + 90_000;
    w.setNow(evenLater);
    const off = await c.post('/api/auth/2fa/disable', { password: PASSWORD, code: codeFor(t.secret, stepAt(evenLater)) });
    assert.equal(off.status, 204);
    const n = await w.db.first<{ n: number }>('SELECT count(*) AS n FROM trusted_devices');
    assert.equal(n?.n, 0);
    w.setNow(undefined);
  });

  it('refuses to disable with the wrong password', async () => {
    const t = await enrolled();
    const res = await t.client.post('/api/auth/2fa/disable', { password: 'Wrong-Password-1', code: codeFor(t.secret, stepAt(Date.now())) });
    assert.equal(res.status, 401);
  });

  it('stores the secret encrypted', async () => {
    const t = await enrolled();
    const row = await w.db.first<{ mfa_secret: string }>('SELECT mfa_secret FROM users WHERE id = $1', [t.id]);
    assert.ok(row?.mfa_secret.startsWith('v1.'));
    assert.ok(!row?.mfa_secret.includes(t.secret));
  });
});

describe('password reset', () => {
  it('always answers 202, only e-mails real accounts, and the link works once', async () => {
    const { client, email } = await signedIn(w, 'student', 'Chidi Obi');
    await w.runner.drain();
    w.mail.sent.length = 0;
    const c = new Client(w.app, '10.9.9.1');
    const ghost = await c.post('/api/auth/password/forgot', { email: 'ghost@school.test' });
    const real = await c.post('/api/auth/password/forgot', { email });
    assert.deepEqual([ghost.status, real.status], [202, 202]);
    assert.deepEqual(ghost.body, real.body, 'the answer does not give away who has an account');
    assert.equal(real.body['sending'], false, 'no mail server is set, so the page must not promise an e-mail');
    await w.runner.drain();
    assert.equal(w.mail.sent.length, 1, 'only the real account got a message');
    const mail = w.mail.sent[0];
    assert.equal(mail?.to, email);
    const token = /token=([A-Za-z0-9_-]+)/.exec(mail?.text ?? '')?.[1];
    assert.ok(token, 'the mail contains a reset link');
    const row = await w.db.first<{ payload: Record<string, unknown> }>(`SELECT payload FROM jobs WHERE type = 'email.send' ORDER BY created_at DESC LIMIT 1`);
    assert.deepEqual(row?.payload, {}, 'the one-time link is wiped from the job once it has been sent');

    assert.equal((await c.post('/api/auth/password/reset', { token, password: 'tiny' })).status, 422);
    const done = await c.post('/api/auth/password/reset', { token, password: 'Brand-New-Pass-77' });
    assert.equal(done.status, 200);
    assert.equal((await client.get('/api/me')).status, 401, 'every old session is signed out');
    assert.equal((await c.post('/api/auth/password/reset', { token, password: 'Another-Pass-88' })).status, 410, 'one use only');
    const login = await new Client(w.app, '10.9.9.2').post('/api/auth/login', { email, password: 'Brand-New-Pass-77', remember: false });
    assert.equal(login.status, 200);
    await w.runner.drain();
    assert.ok(w.mail.sent.some((m) => m.subject.includes('password was changed')), 'a change notice goes out');
  });

  it('rejects an invented or expired token', async () => {
    const c = new Client(w.app, '10.9.9.3');
    assert.equal((await c.post('/api/auth/password/reset', { token: 'x'.repeat(43), password: 'Brand-New-Pass-77' })).status, 410);
    const { email } = await signedIn(w, 'student');
    await c.post('/api/auth/password/forgot', { email });
    await w.runner.drain();
    const token = /token=([A-Za-z0-9_-]+)/.exec(w.mail.sent[w.mail.sent.length - 1]?.text ?? '')?.[1] ?? '';
    await w.db.query(`UPDATE password_resets SET expires_at = now() - interval '1 second'`);
    assert.equal((await c.post('/api/auth/password/reset', { token, password: 'Brand-New-Pass-77' })).status, 410);
  });

  it('limits how many reset mails one address can trigger', async () => {
    const { email } = await signedIn(w, 'student');
    await w.runner.drain();
    w.mail.sent.length = 0;
    const c = new Client(w.app, '10.9.9.4');
    for (let i = 0; i < 6; i++) assert.equal((await c.post('/api/auth/password/forgot', { email })).status, 202);
    await w.runner.drain();
    assert.equal(w.mail.sent.length, 3);
  });
});
