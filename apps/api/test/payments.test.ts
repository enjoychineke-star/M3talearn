import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, beforeEach, describe, it } from 'node:test';
import type { GatewayPayment, PaymentGateway } from '../src/modules/payments/index.js';
import { Paystack } from '../src/modules/payments/paystack.js';
import { PAID_ROUTES } from '../src/paid-routes.js';
import { Client, ORIGIN, signedIn, startWorld, testConfig, type TestWorld } from './helpers.js';

const KEY = 'sk_test_abc123';
const DAY = 86_400_000;
const T0 = Date.UTC(2027, 0, 10, 9);

/** Stands in for Paystack: remembers what was started and says whatever the test wants. */
class FakePaystack implements PaymentGateway {
  readonly started: Array<{ reference: string; email: string; amountKobo: number; returnUrl: string }> = [];
  readonly answers = new Map<string, Partial<GatewayPayment>>();
  down = false;
  looks = 0;
  async start(input: { reference: string; email: string; amountKobo: number; returnUrl: string }) {
    if (this.down) throw new Error('down');
    this.started.push(input);
    return { url: `https://checkout.paystack.com/${input.reference}` };
  }
  async look(reference: string): Promise<GatewayPayment | null> {
    this.looks += 1;
    if (this.down) throw new Error('down');
    const order = this.started.find((s) => s.reference === reference);
    if (!order) return null;
    return { status: 'abandoned', reference, amountKobo: order.amountKobo, currency: 'NGN', channel: 'card', ...this.answers.get(reference) };
  }
  pay(reference: string) { this.answers.set(reference, { status: 'success' }); }
}

type Body = Record<string, unknown>;
const access = async (c: Client) => (await c.get('/api/access')).body as { state: string; allowed: boolean; until: string | null };
const checkout = async (c: Client, body: Body = {}) => (await c.post('/api/payments/checkout', body)) as unknown as { status: number; body: { reference: string; url: string; error?: { message: string } } };

describe('payments switched off', () => {
  let w: TestWorld;
  before(async () => { w = await startWorld(); });
  after(() => w.close());
  it('locks nothing and sells nothing', async () => {
    const { client, id } = await signedIn(w, 'student');
    assert.equal((await access(client)).state, 'open');
    assert.equal((await client.get('/api/plan')).body['enabled'], false);
    assert.equal((await client.post('/api/payments/checkout')).status, 503);
    assert.equal((await client.post('/api/notes', { title: 'x', body: 'y' })).status, 201);
    assert.equal((await w.db.query('SELECT 1 FROM payment_trials WHERE user_id = $1', [id])).length, 0, 'free days have not begun');
    assert.equal((await client.post('/api/payments/paystack', {})).status, 404);
  });
});

describe('payments settings', () => {
  it('refuses a wrong key, a test key in production and another currency, without repeating the key', () => {
    assert.throws(() => testConfig({ PAYSTACK_SECRET_KEY: 'pk_live_oops' }), (e: Error) => /sk_test_/.test(e.message) && !e.message.includes('oops'));
    assert.throws(() => testConfig({ PAYSTACK_SECRET_KEY: KEY, BILLING_CURRENCY: 'USD' }), /NGN/);
    assert.throws(() => testConfig({ NODE_ENV: 'production', ALLOWED_ORIGINS: 'https://x.test', PAYSTACK_SECRET_KEY: KEY }), /test key/);
    assert.equal(testConfig({ PAYSTACK_SECRET_KEY: '' }).payments.secretKey, undefined);
  });
});

describe('payments', () => {
  let w: TestWorld;
  const pay = new FakePaystack();
  before(async () => { w = await startWorld({ PAYSTACK_SECRET_KEY: KEY }, { paymentGateway: pay }); });
  beforeEach(() => { w.setNow(T0); pay.down = false; });
  after(() => w.close());

  /** The webhook, as Paystack sends it: no Origin, signed bytes. */
  const webhook = (body: Body, key = KEY) => {
    const payload = JSON.stringify(body);
    return w.app.inject({ method: 'POST', url: '/api/payments/paystack', headers: { 'content-type': 'application/json', 'x-paystack-signature': createHmac('sha512', key).update(payload).digest('hex') }, payload });
  };
  const buy = async (c: Client, body: Body = {}) => {
    const { body: made, status } = await checkout(c, body);
    assert.equal(status, 200, JSON.stringify(made));
    pay.pay(made.reference);
    assert.equal((await new Client(w.app).post(`/api/payments/${made.reference}/confirm`)).body['status'], 'paid');
    return made.reference;
  };

  it('names only routes that exist', () => {
    for (const route of PAID_ROUTES) {
      const [method, url] = route.split(' ') as ['POST', string];
      assert.ok(w.app.hasRoute({ method, url }), route);
    }
  });

  it('gives 14 free days, then locks only what needs a plan', async () => {
    const { client } = await signedIn(w, 'student');
    assert.deepEqual(await access(client), { state: 'trial', allowed: true, until: new Date(T0 + 14 * DAY).toISOString(), school: null });
    const note = await client.post('/api/notes', { title: 'Osmosis', body: 'Water moves.' });
    assert.equal(note.status, 201);
    w.setNow(T0 + 14 * DAY - 1000);
    assert.equal((await access(client)).allowed, true);
    w.setNow(T0 + 14 * DAY + 1000);
    assert.equal((await access(client)).state, 'ended');
    for (const [url, body] of [['/api/notes', { title: 'x', body: 'y' }], ['/api/quizzes', {}], ['/api/exams', {}], ['/api/tutor/messages', {}], ['/api/planner/generate', {}], ['/api/flashcards/generate', {}]] as const) {
      const res = await client.post(url, body);
      assert.equal(res.status, 402, url);
      assert.equal((res.body['error'] as Body)['code'], 'plan_required');
    }
    // Neither is someone who asks for help.
    const cry = await client.post('/api/tutor/messages', { conversationId: 'a'.repeat(32), message: 'I want to kill myself' });
    assert.equal(cry.status, 200);
    // Their own work and results are never locked away.
    for (const url of [`/api/notes/${String(note.body['id'])}`, '/api/notes', '/api/dashboard/overview', '/api/analytics', '/api/guidance', '/api/flashcards/decks', '/api/classes', '/api/assignments']) assert.equal((await client.get(url)).status, 200, url);
    assert.equal((await client.put(`/api/notes/${String(note.body['id'])}`, { title: 'Osmosis', body: 'Still mine.' })).status, 200);
  });

  it('asks teachers for nothing', async () => {
    const { client } = await signedIn(w, 'teacher');
    assert.equal((await access(client)).state, 'open');
  });

  it('sells a student one month, and only when Paystack says so', async () => {
    const { client, email } = await signedIn(w, 'student', 'Ada Obi');
    await access(client);
    w.setNow(T0 + 20 * DAY);
    const { body } = await checkout(client);
    const sent = pay.started.at(-1);
    assert.deepEqual([sent?.email, sent?.amountKobo, sent?.returnUrl], [email, 350_000, `${ORIGIN}/paid/${body.reference}`]);
    const parent = new Client(w.app);
    assert.equal((await parent.post(`/api/payments/${body.reference}/confirm`)).body['status'], 'pending', 'coming back from the page proves nothing');
    assert.equal((await access(client)).allowed, false);
    pay.pay(body.reference);
    assert.deepEqual((await parent.post(`/api/payments/${body.reference}/confirm`)).body, { status: 'paid' }, 'says nothing about whose it is');
    assert.deepEqual(await access(client), { state: 'plan', allowed: true, until: new Date(T0 + 50 * DAY).toISOString(), school: null });
    assert.equal((await client.post('/api/notes', { title: 'x', body: 'y' })).status, 201);
    await w.runner.drain();
    const receipt = w.mail.sent.filter((m) => m.to === email).at(-1);
    assert.match(receipt?.text ?? '', /₦3,500[\s\S]*Reference: m3ta-/);
    w.setNow(T0 + 50 * DAY + 1000);
    assert.equal((await access(client)).state, 'ended');
  });

  it('buys one month however many times and ways it is confirmed', async () => {
    const { client, id } = await signedIn(w, 'student');
    const { body } = await checkout(client);
    pay.pay(body.reference);
    await Promise.all([...Array(6)].map(() => new Client(w.app).post(`/api/payments/${body.reference}/confirm`)));
    await webhook({ event: 'charge.success', data: { reference: body.reference } });
    await w.runner.drain();
    assert.equal((await w.db.query('SELECT 1 FROM access_periods WHERE subscriber_id = $1', [id])).length, 1);
    assert.equal((await access(client)).until, new Date(T0 + 30 * DAY).toISOString());
  });

  it('adds an early payment to the end, and refuses paying far ahead', async () => {
    const { client } = await signedIn(w, 'student');
    await buy(client);
    await buy(client);
    await buy(client);
    assert.equal((await access(client)).until, new Date(T0 + 90 * DAY).toISOString());
    assert.equal((await checkout(client)).status, 409);
  });

  it('carries on with the same payment when the button is pressed twice', async () => {
    const { client } = await signedIn(w, 'student');
    const first = await checkout(client);
    assert.equal((await checkout(client)).body.reference, first.body.reference);
    pay.pay(first.body.reference);
    const next = await checkout(client);
    assert.notEqual(next.body.reference, first.body.reference, 'a paid one is not offered again');
    assert.equal((await access(client)).state, 'plan', 'and it was noticed');
  });

  it('does not open anything for the wrong amount or currency', async () => {
    for (const wrong of [{ amountKobo: 100 }, { currency: 'USD' }]) {
      const { client, id } = await signedIn(w, 'student');
      const { body } = await checkout(client);
      pay.answers.set(body.reference, { status: 'success', ...wrong });
      assert.equal((await new Client(w.app).post(`/api/payments/${body.reference}/confirm`)).body['status'], 'review');
      assert.equal((await access(client)).state, 'trial');
      assert.equal((await w.db.query('SELECT 1 FROM access_periods WHERE subscriber_id = $1', [id])).length, 0);
    }
  });

  it('believes no message that is unsigned, or that Paystack does not back up', async () => {
    const { client } = await signedIn(w, 'student');
    const { body } = await checkout(client);
    const event = { event: 'charge.success', data: { reference: body.reference, status: 'success', amount: 350_000 } };
    assert.equal((await webhook(event, 'sk_test_other')).statusCode, 401);
    assert.equal((await w.app.inject({ method: 'POST', url: '/api/payments/paystack', headers: { 'content-type': 'application/json' }, payload: event })).statusCode, 401);
    assert.equal((await webhook(event)).statusCode, 200);
    await w.runner.drain();
    assert.equal((await access(client)).state, 'trial', 'signed, but Paystack says it is not paid');
    pay.pay(body.reference);
    await webhook(event);
    await w.runner.drain();
    assert.equal((await access(client)).state, 'plan');
    assert.equal((await webhook({ event: 'charge.success', data: { reference: 'someone-elses' } })).statusCode, 200);
    assert.equal((await webhook({ event: 'x' })).statusCode, 200);
  });

  it('finds a payment nobody told it about', async () => {
    const { client } = await signedIn(w, 'student');
    const { body } = await checkout(client);
    pay.pay(body.reference);
    w.setNow(T0 + 10 * 60_000);
    await w.runner.runPeriodic('payments.sweep');
    assert.equal((await access(client)).state, 'plan');
  });

  it('gives up on unpaid orders after days, but still accepts the money if it comes', async () => {
    const { client, id } = await signedIn(w, 'student');
    const { body } = await checkout(client);
    w.setNow(T0 + 4 * DAY);
    await w.runner.runPeriodic('payments.sweep');
    assert.equal((await w.db.first<{ status: string }>('SELECT status FROM payment_orders WHERE payer_id = $1', [id]))?.status, 'expired');
    pay.pay(body.reference);
    assert.equal((await new Client(w.app).post(`/api/payments/${body.reference}/confirm`)).body['status'], 'paid');
  });

  it('says so when Paystack is down, and charges nothing', async () => {
    const { client } = await signedIn(w, 'student');
    pay.down = true;
    const res = await checkout(client);
    assert.equal(res.status, 503);
    assert.match(res.body.error?.message ?? '', /not been charged/);
    pay.down = false;
    const { body } = await checkout(client);
    pay.pay(body.reference);
    pay.down = true;
    assert.equal((await new Client(w.app).post(`/api/payments/${body.reference}/confirm`)).body['status'], 'pending');
  });

  it('ends a plan that was refunded and moves later months forward', async () => {
    const { client, id } = await signedIn(w, 'student');
    const first = await buy(client);
    await buy(client);
    w.setNow(T0 + 10 * DAY);
    pay.answers.set(first, { status: 'reversed' });
    await webhook({ event: 'refund.processed', data: { transaction_reference: first } });
    await w.runner.drain();
    assert.deepEqual([(await access(client)).state, (await access(client)).until], ['plan', new Date(T0 + 40 * DAY).toISOString()]);
    const admin = await signedIn(w, 'admin');
    const order = await w.db.first<{ id: string; reference: string }>(`SELECT id, reference FROM payment_orders WHERE payer_id = $1 AND status = 'paid'`, [id]);
    pay.answers.set(order?.reference ?? '', { status: 'reversed' });
    assert.deepEqual((await admin.client.post(`/api/admin/payments/${order?.id}/check`)).body, { status: 'refunded' });
    assert.notEqual((await access(client)).state, 'plan');
    assert.equal((await w.db.query(`SELECT 1 FROM subscriptions WHERE subscriber_id = $1 AND status <> 'canceled'`, [id])).length, 0);
  });

  it('sells a school places, first come first served, and prices added ones by the days left', async () => {
    const a = w.platform.admin;
    const school = await a.createSchool({ name: 'Greenfield', city: 'Lagos', country: 'Nigeria', plan: 'free', status: 'active', seats: 0 });
    const teacher = await signedIn(w, 'teacher');
    assert.equal((await checkout(teacher.client, { seats: 2 })).status, 409, 'not in a school yet');
    await a.assignMember({ userId: teacher.id, role: 'teacher', schoolId: school.id });
    const kids: Array<{ client: Client; id: string }> = [];
    for (let i = 0; i < 3; i++) {
      const kid = await signedIn(w, 'student');
      await access(kid.client);
      await a.assignMember({ userId: kid.id, role: 'student', schoolId: school.id });
      kids.push(kid);
    }
    w.setNow(T0 + 20 * DAY);
    const states = async () => Promise.all(kids.map(async (k) => (await access(k.client)).state));
    assert.deepEqual(await states(), ['ended', 'ended', 'ended']);
    assert.equal((await checkout(teacher.client, { kind: 'add', seats: 1 })).status, 409, 'nothing to add to');
    await buy(teacher.client, { seats: 2 });
    assert.equal(pay.started.at(-1)?.amountKobo, 400_000);
    assert.deepEqual(await states(), ['school', 'school', 'ended']);
    w.setNow(T0 + 35 * DAY);
    await buy(teacher.client, { kind: 'add', seats: 1 });
    assert.equal(pay.started.at(-1)?.amountKobo, 100_000, 'half a month left');
    assert.deepEqual(await states(), ['school', 'school', 'school']);
    const plan = (await teacher.client.get('/api/plan')).body['school'] as Body;
    assert.deepEqual([plan['students'], plan['seats'], plan['until']], [3, 3, new Date(T0 + 50 * DAY).toISOString()]);
    await buy(teacher.client, { seats: 3 });
    w.setNow(T0 + 52 * DAY);
    assert.deepEqual(await states(), ['school', 'school', 'school'], 'no gap at the renewal');
    await w.runner.runPeriodic('payments.daily');
    const sub = await w.db.first<Body>(`SELECT plan, seats, amount_cents, source FROM subscriptions WHERE subscriber_id = $1 AND status = 'active'`, [school.id]);
    assert.deepEqual(sub, { plan: 'school', seats: 3, amount_cents: 600_000, source: 'online' });
    w.setNow(T0 + 81 * DAY);
    assert.deepEqual(await states(), ['ended', 'ended', 'ended']);
    await w.runner.runPeriodic('payments.daily');
    assert.equal((await w.db.query(`SELECT 1 FROM subscriptions WHERE subscriber_id = $1 AND status <> 'canceled'`, [school.id])).length, 0);
  });

  it('honours plans entered by hand and does not sell over them', async () => {
    const { client, id } = await signedIn(w, 'student');
    await access(client);
    await w.platform.admin.createSubscription({ subscriberType: 'student', subscriberId: id, plan: 'pro', amountCents: 0, renewsAt: null });
    w.setNow(T0 + 100 * DAY);
    assert.deepEqual([(await access(client)).state, (await checkout(client)).status], ['plan', 409]);
  });

  it('reminds once, three days before the end, unless the next month is paid', async () => {
    const one = await signedIn(w, 'student');
    const two = await signedIn(w, 'student');
    await buy(one.client);
    await buy(two.client);
    await buy(two.client);
    w.setNow(T0 + 28 * DAY);
    await w.runner.runPeriodic('payments.daily');
    await w.runner.runPeriodic('payments.daily');
    await w.runner.drain();
    const reminders = (email: string) => w.mail.sent.filter((m) => m.to === email && /ends soon/.test(m.subject)).length;
    assert.deepEqual([reminders(one.email), reminders(two.email)], [1, 0]);
  });

  it('shows admins every payment, and nobody else', async () => {
    const admin = await signedIn(w, 'admin');
    const list = (await admin.client.get('/api/admin/payments?status=paid')).body as { total: number; items: Array<Body> };
    assert.ok(list.total > 5 && list.items.every((i) => i['status'] === 'paid' && i['checkoutUrl'] === null && typeof i['payer'] === 'string'));
    const kid = await signedIn(w, 'student');
    assert.equal((await kid.client.get('/api/admin/payments')).status, 403);
    assert.equal((await new Client(w.app).get('/api/plan')).status, 401);
    assert.equal((await checkout(kid.client, { seats: 5 })).status, 422);
    assert.equal((await new Client(w.app).post(`/api/payments/m3ta-${'0'.repeat(32)}/confirm`)).status, 404);
  });
});

describe('Paystack client', () => {
  const real = globalThis.fetch;
  after(() => { globalThis.fetch = real; });
  const answer = (status: number, body: unknown) => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, init }); return new Response(JSON.stringify(body), { status }); }) as typeof fetch;
    return calls;
  };
  const order = { reference: 'm3ta-1', email: 'a@b.test', amountKobo: 350_000, returnUrl: 'https://x.test/paid/m3ta-1' };
  it('asks for the payment page the way the specification says', async () => {
    const calls = answer(200, { status: true, message: 'ok', data: { authorization_url: 'https://checkout.paystack.com/abc', access_code: 'abc', reference: 'm3ta-1' } });
    assert.deepEqual(await new Paystack(KEY).start(order), { url: 'https://checkout.paystack.com/abc' });
    assert.equal(calls[0]?.url, 'https://api.paystack.co/transaction/initialize');
    assert.equal((calls[0]?.init.headers as Record<string, string>)['Authorization'], `Bearer ${KEY}`);
    const sent = JSON.parse(String(calls[0]?.init.body)) as Body;
    assert.deepEqual([sent['amount'], sent['currency'], sent['reference'], sent['callback_url']], [350_000, 'NGN', 'm3ta-1', order.returnUrl]);
  });
  it('never sends anyone to a page that is not Paystack', async () => {
    for (const url of ['https://evil.test/x', 'http://checkout.paystack.com/x', 'https://notpaystack.com/x']) {
      answer(200, { status: true, data: { authorization_url: url, reference: 'm3ta-1' } });
      await assert.rejects(new Paystack(KEY).start(order));
    }
  });
  it('reads a check, an unknown reference and an outage', async () => {
    answer(200, { status: true, data: { status: 'success', reference: 'm3ta-1', amount: 350_000, currency: 'NGN', channel: 'ussd' } });
    assert.deepEqual(await new Paystack(KEY).look('m3ta-1'), { status: 'success', reference: 'm3ta-1', amountKobo: 350_000, currency: 'NGN', channel: 'ussd' });
    answer(404, { status: false });
    assert.equal(await new Paystack(KEY).look('m3ta-1'), null);
    answer(401, { status: false });
    await assert.rejects(new Paystack(KEY).look('m3ta-1'), (e: Error) => !e.message.includes(KEY));
  });
});
