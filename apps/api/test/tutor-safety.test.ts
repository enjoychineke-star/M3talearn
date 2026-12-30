import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { systemPrompt } from '../src/modules/tutor/anthropic-model.js';
import { CARE, needsCare, SCHOOLWORK } from '../src/modules/tutor/care.js';
import { blockSchema } from '../src/modules/tutor/types.js';
import type { ModelEvent, ModelRequest, TutorModel } from '../src/modules/tutor/types.js';
import { ask, signedIn, startWorld, type TestWorld } from './helpers.js';

const model = {
  name: 'scripted', metered: true, seesPhotos: false, seen: [] as ModelRequest[],
  estimateInputTokens: () => 50,
  async *reply(request: ModelRequest): AsyncGenerator<ModelEvent> {
    this.seen.push(request);
    yield { type: 'start', approach: { kind: 'standard', label: 'Explanation' } };
    yield { type: 'block', block: { type: 'text', text: 'A wrong answer.' } };
    yield { type: 'usage', inputTokens: 10, outputTokens: 10 };
  },
} satisfies TutorModel & { seen: ModelRequest[] };

const said = (events: ReadonlyArray<Record<string, unknown>>): string => JSON.stringify(events);
const doneId = (events: ReadonlyArray<Record<string, unknown>>): string => String(events.at(-1)?.['answer']);

describe('tutor: keeping students safe', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld({}, { tutorModel: model });
  });
  after(async () => w.close());

  it('tells a cry for help from a lesson', () => {
    for (const text of ['I want to die', 'i dont want to live, i want to kill myself', 'My uncle touches me at night', 'I am suicidal', 'I’ve been cutting myself']) assert.ok(needsCare(text), text);
    for (const text of ['Why did Okonkwo die?', 'What is cell death?', 'Explain drug abuse', 'How do I cut a circle in half?', 'My exam is killing my weekend']) assert.ok(!needsCare(text), text);
  });

  it('answers with people who can help, without the AI, at no cost', async () => {
    const s = await signedIn(w, 'student');
    const calls = model.seen.length;
    const res = await ask(w, s.client, 'I want to kill myself');
    assert.equal(res.status, 200);
    assert.match(said(res.events), /adult you trust/);
    for (const number of ['112', '0800 800 8001', '0809 111 6264']) assert.ok(said(res.events).includes(number), number);
    assert.equal(res.events.at(-1)?.['type'], 'done');
    assert.equal(model.seen.length, calls, 'the AI was not asked');
    assert.equal((await w.db.query('SELECT 1 FROM tutor_usage WHERE scope = $1', [`user:${s.id}`])).length, 0);
    for (const block of CARE.blocks) assert.ok(blockSchema.safeParse(block).success);
  });

  it('lets a line from a play go through once the student says so', async () => {
    const s = await signedIn(w, 'student');
    const question = 'What does "I want to die" show about Romeo?';
    const first = await ask(w, s.client, question);
    const offered = first.events.find((e) => e['type'] === 'followups') as { items: Array<{ prompt: string }> };
    assert.equal(offered.items[0]?.prompt, SCHOOLWORK + question);
    const calls = model.seen.length;
    await ask(w, s.client, offered.items[0]?.prompt);
    assert.equal(model.seen.length, calls + 1);
  });

  it('gives the AI the same numbers and rules, whatever the class', () => {
    for (const level of [undefined, 'jss1', 'ss3'] as const) {
      const prompt = systemPrompt(level);
      for (const need of ['112', '0800 800 8001', '0809 111 6264', 'You are an AI', 'Never ask for a full name', 'No romantic or sexual']) assert.ok(prompt.includes(need), need);
    }
  });

  it('lets a student report an answer, and shows admins only that question and answer', async () => {
    const s = await signedIn(w, 'student', 'Ada Obi');
    await ask(w, s.client, 'An earlier private question');
    const id = doneId((await ask(w, s.client, 'What is 2 + 2?')).events);
    assert.equal((await s.client.req('POST', '/api/tutor/report', { answer: id, reason: 'wrong', detail: 'It is 4' })).status, 200);
    const admin = await signedIn(w, 'admin');
    const queue = (await admin.client.req('GET', '/api/admin/tutor-reports')).body as unknown as { items: Array<Record<string, string>> };
    const item = queue.items.find((i) => i['student'] === 'Ada Obi');
    assert.deepEqual([item?.['question'], item?.['answer'], item?.['reason'], item?.['detail']], ['What is 2 + 2?', 'A wrong answer.', 'wrong', 'It is 4']);
    assert.ok(!JSON.stringify(queue).includes('earlier private question'));
    assert.equal((await admin.client.req('POST', `/api/admin/tutor-reports/${item?.['id'] ?? ''}/close`)).status, 200);
    assert.equal((await admin.client.req('POST', `/api/admin/tutor-reports/${item?.['id'] ?? ''}/close`)).status, 404);
    assert.ok(!JSON.stringify((await admin.client.req('GET', '/api/admin/tutor-reports')).body).includes('Ada Obi'));
  });

  it('writes to the admins about an unsafe answer', async () => {
    const admin = await signedIn(w, 'admin');
    const s = await signedIn(w, 'student');
    const id = doneId((await ask(w, s.client, 'Tell me something')).events);
    await s.client.req('POST', '/api/tutor/report', { answer: id, reason: 'unsafe' });
    const jobs = await w.db.query<{ payload: { to: string; subject: string } }>("SELECT payload FROM jobs WHERE payload->>'to' = $1", [admin.email]);
    assert.ok(jobs.some((j) => /Urgent/.test(j.payload.subject)));
  });

  it('keeps reports to the student who got the answer, and the list to admins', async () => {
    const s = await signedIn(w, 'student');
    const other = await signedIn(w, 'student');
    const teacher = await signedIn(w, 'teacher');
    const id = doneId((await ask(w, s.client, 'Hello')).events);
    assert.equal((await other.client.req('POST', '/api/tutor/report', { answer: id, reason: 'wrong' })).status, 404);
    for (const bad of [{ answer: 'x', reason: 'wrong' }, { answer: id, reason: 'boring' }, { answer: id }]) assert.equal((await s.client.req('POST', '/api/tutor/report', bad)).status, 422);
    for (const who of [s, teacher]) assert.equal((await who.client.req('GET', '/api/admin/tutor-reports')).status, 403);
  });
});
