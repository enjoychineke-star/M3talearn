import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { AiError, AnthropicClient } from '../src/platform/ai/anthropic.js';
import { checkDraft, leadingNumber, promptKey, type DraftInput } from '../src/modules/authoring/checks.js';
import { evaluate, ExpressionError } from '../src/modules/authoring/expression.js';
import { AnthropicQuestionWriter, type QuestionWriter, type WriteRequest, type WriteResult } from '../src/modules/authoring/writer.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

describe('authoring: the number checker', () => {
  it('calculates like a calculator', () => {
    const cases: Array<[string, number]> = [
      ['12*15', 180], ['2+3*4', 14], ['(2+3)*4', 20], ['10/4', 2.5], ['-2^2', -4], ['2^3^2', 512], ['2^-1', 0.5], ['--3', 3],
      ['sqrt(16)+abs(-3)', 7], ['1.5e2', 150], ['3*pi', 3 * Math.PI], ['ln(e)', 1], ['log(1000)', 3], ['  7 - 2 - 1 ', 4], ['((((1))))', 1],
    ];
    for (const [source, expected] of cases) assert.ok(Math.abs(evaluate(source) - expected) < 1e-9, source);
  });

  it('refuses anything that is not plain arithmetic', () => {
    const bad = ['1/0', '', '2(3)', '2x', 'foo(1)', 'process.exit()', "require('fs')", 'constructor', '__proto__', '1; 2', '1 2', '(1', '1)', '10^400', 'sqrt(-1)', 'ln(0)', '1e999', "'a'", '`x`', '2 ** 3', '1 + ', 'x'.repeat(201), `${'('.repeat(60)}1${')'.repeat(60)}`, 'sqrt 4'];
    for (const source of bad) assert.throws(() => evaluate(source), ExpressionError, JSON.stringify(source.slice(0, 30)));
  });

  it('reads the number at the start of an answer', () => {
    assert.equal(leadingNumber('12 cm'), 12);
    assert.equal(leadingNumber('-3.5'), -3.5);
    assert.equal(leadingNumber('$1,200$ naira'), 1200);
    assert.equal(leadingNumber('x = 4'), null);
    assert.equal(leadingNumber('.5'), 0.5);
  });
});

const q = (over: Partial<DraftInput> = {}): DraftInput => ({
  difficulty: 2,
  prompt: 'A trader buys 12 books at 15 naira each. What is the total cost?',
  options: ['180 naira', '170 naira', '190 naira', '27 naira'],
  explanation: 'Multiply the number of books by the price: 12 times 15 is 180.',
  numeric: { expression: '12*15', decimalPlaces: 0 },
  ...over,
});

describe('authoring: what code can check without trusting the writer', () => {
  it('passes a numeric question whose marked answer is recomputed', () => {
    const r = checkDraft(q());
    assert.ok(r.ok && r.status === 'passed');
    assert.match(r.ok ? r.note : '', /12\*15 = 180/);
  });

  it('rejects a marked answer that disagrees with the working', () => {
    const r = checkDraft(q({ options: ['190 naira', '180 naira', '170 naira', '27 naira'] }));
    assert.ok(!r.ok);
    assert.match(r.ok ? '' : r.reason, /marked answer is 190 but the working gives 180/);
  });

  it('rejects a wrong answer that has the same value as the right one, and options that are not numbers', () => {
    assert.ok(!checkDraft(q({ options: ['180 naira', '180.0 naira', '190 naira', '27 naira'] })).ok);
    const r = checkDraft(q({ options: ['180 naira', 'one hundred', '190 naira', '27 naira'] }));
    assert.ok(!r.ok);
    assert.match(r.ok ? '' : r.reason, /start with a number/);
  });

  it('rounds the working to the stated places before comparing', () => {
    assert.ok(checkDraft(q({ prompt: 'Divide 22 by 7, to 2 decimal places.', options: ['3.14', '3.15', '3.41', '7.22'], numeric: { expression: '22/7', decimalPlaces: 2 } })).ok);
    assert.ok(!checkDraft(q({ prompt: 'Divide 22 by 7, to 1 decimal place.', options: ['3.14', '3.15', '3.41', '7.22'], numeric: { expression: '22/7', decimalPlaces: 1 } })).ok);
  });

  it('rejects an expression it cannot calculate', () => {
    const r = checkDraft(q({ numeric: { expression: 'process.exit()', decimalPlaces: 0 } }));
    assert.ok(!r.ok);
    assert.match(r.ok ? '' : r.reason, /could not be calculated/);
  });

  it('passes a question with nothing to recompute, but says a person must check it', () => {
    const r = checkDraft(q({ prompt: 'Which figure of speech is "the wind whispered"?', options: ['Personification', 'Simile', 'Metaphor', 'Hyperbole'], numeric: null }));
    assert.ok(r.ok && r.status === 'unchecked');
    assert.match(r.ok ? r.note : '', /person must verify/);
  });

  it('rejects repeated answers, an answer that repeats the question, and "all of the above"', () => {
    assert.ok(!checkDraft(q({ numeric: null, options: ['Same', ' same ', 'b', 'c'] })).ok);
    assert.ok(!checkDraft(q({ numeric: null, prompt: 'What is the capital of Nigeria?', options: ['What is the capital of Nigeria?', 'Lagos', 'Kano', 'Ibadan'] })).ok);
    assert.ok(!checkDraft(q({ numeric: null, options: ['A', 'B', 'C', 'All of the above'] })).ok);
  });

  it('treats the same wording as the same question', () => {
    assert.equal(promptKey('What is  $x^2$ ?'), promptKey('what is x^2 ?'));
    assert.notEqual(promptKey('What is x?'), promptKey('What is y?'));
  });
});

/** A writer whose output each test sets. */
class ScriptedWriter implements QuestionWriter {
  readonly name = 'scripted';
  calls = 0;
  requests: WriteRequest[] = [];
  constructor(
    readonly metered: boolean,
    public script: (request: WriteRequest, signal: AbortSignal) => Promise<WriteResult>,
  ) {}
  estimateInputTokens(): number {
    return 50;
  }
  write(request: WriteRequest, signal: AbortSignal): Promise<WriteResult> {
    this.calls += 1;
    this.requests.push(request);
    return this.script(request, signal);
  }
}

const SURDS = 'mathematics.ss1.surds';
const good = (n: number, answer = 6 * n): DraftInput => ({
  difficulty: 2,
  prompt: `Question ${n}: what is 6 multiplied by ${n}?`,
  options: [String(answer), String(answer + 1), String(answer - 1), String(answer + 6)],
  explanation: `Multiply 6 by ${n} to get ${answer}.`,
  numeric: { expression: `6*${n}`, decimalPlaces: 0 },
});
const result = (questions: unknown[], inputTokens = 100, outputTokens = 300): Promise<WriteResult> => Promise.resolve({ questions, inputTokens, outputTokens });
const spent = async (w: TestWorld, who: string): Promise<number> => (await w.db.first<{ tokens: number }>(`SELECT tokens FROM authoring_usage WHERE scope = $1`, [`user:${who}`]))?.tokens ?? 0;
const post = (c: Client, url: string, body: unknown) => c.req('POST', url, body);

describe('authoring: drafting, approving and publishing', () => {
  let w: TestWorld;
  const writer = new ScriptedWriter(true, () => result([]));
  before(async () => {
    w = await startWorld({ AUTHORING_USER_DAILY_TOKENS: '1000', AUTHORING_MAX_OUTPUT_TOKENS: '500', TUTOR_TOTAL_TIMEOUT_MS: '5000', TUTOR_FIRST_CHUNK_TIMEOUT_MS: '1000' }, { questionWriter: writer });
  });
  after(async () => w.close());

  it('is for teachers and admins only', async () => {
    const student = await signedIn(w, 'student');
    const anon = new Client(w.app);
    for (const [method, url] of [['POST', '/api/authoring/generate'], ['POST', '/api/authoring/drafts'], ['GET', '/api/authoring/drafts'], ['GET', '/api/authoring/coverage'], ['GET', '/api/authoring/bank?topicId=x'], ['POST', '/api/authoring/bank/x'], ['POST', '/api/authoring/drafts/x/review'], ['POST', '/api/authoring/drafts/x/withdraw']] as const) {
      assert.equal((await student.client.req(method, url, {})).status, 403, `student ${url}`);
      assert.equal((await anon.req(method, url, {})).status, 401, `anon ${url}`);
    }
    for (const role of ['teacher', 'admin'] as const) {
      const s = await signedIn(w, role);
      assert.equal((await s.client.req('GET', '/api/authoring/drafts')).status, 200, role);
    }
  });

  it('checks what it is given', async () => {
    const t = await signedIn(w, 'teacher');
    const gen = (body: unknown) => post(t.client, '/api/authoring/generate', body);
    assert.equal((await gen({ topicId: 'nope' })).status, 422);
    assert.equal((await gen({ topicId: SURDS, count: 0 })).status, 422);
    assert.equal((await gen({ topicId: SURDS, count: 9 })).status, 422);
    assert.equal((await gen({ topicId: SURDS, difficulty: 4 })).status, 422);
    assert.equal((await gen({ topicId: 'mathematics.ss1.not-a-topic' })).status, 404);
    assert.equal(writer.calls, 0);
  });

  it('queues what passes the checks, throws out what does not, and keeps all of it away from students', async () => {
    const t = await signedIn(w, 'teacher');
    const wrong = { ...good(9), options: ['55', '54', '53', '60'] }; // 6*9 is 54, not 55
    writer.script = () => result([good(1), good(2, 12), { prompt: 'too short' }, wrong, { ...good(3), numeric: null }]);
    const res = await post(t.client, '/api/authoring/generate', { topicId: SURDS, difficulty: 'mixed', count: 5 });
    assert.equal(res.status, 200);
    const body = res.body as { created: Array<{ status: string; check: { status: string }; source: string; topic: string }>; rejected: Array<{ reason: string }>; duplicates: number };
    assert.equal(body.created.length, 3);
    assert.deepEqual(body.created.map((d) => d.check.status), ['passed', 'passed', 'unchecked']);
    assert.ok(body.created.every((d) => d.status === 'pending' && d.source === 'ai'));
    assert.equal(body.created[0]?.topic, 'Mathematics · SS 1 · Surds');
    assert.equal(body.rejected.length, 2);
    assert.match(body.rejected.map((r) => r.reason).join(' '), /right format/);
    assert.match(body.rejected.map((r) => r.reason).join(' '), /marked answer is 55 but the working gives 54/);
    assert.equal(writer.requests.at(-1)?.topic, 'Surds');
    assert.equal(writer.requests.at(-1)?.level, 'SS 1');
    assert.equal(writer.requests.at(-1)?.subject, 'Mathematics');

    assert.equal((await w.db.first<{ n: number }>(`SELECT count(*)::int AS n FROM questions WHERE id LIKE 'q-%'`))?.n, 0, 'nothing is in the quiz bank yet');
    const student = await signedIn(w, 'student');
    const topics = await student.client.req('GET', '/api/quizzes/topics');
    assert.ok(!JSON.stringify(topics.body).includes('Surds'));
    assert.equal((await post(student.client, '/api/quizzes', { topicId: SURDS })).status, 404);

    const failed = await t.client.req('GET', '/api/authoring/drafts?status=rejected');
    const rejected = (failed.body as { drafts: Array<{ check: { status: string; note: string }; reviewNote: string }> }).drafts;
    assert.equal(rejected.length, 1);
    assert.equal(rejected[0]?.check.status, 'failed');
    assert.match(rejected[0]?.reviewNote ?? '', /^Failed the automatic check/);
    assert.equal(((await t.client.req('GET', '/api/authoring/drafts')).body as { total: number }).total >= 3, true);
  });

  it('does not queue the same question twice, but lets a corrected one through after a failed check', async () => {
    const t = await signedIn(w, 'teacher');
    writer.script = () => result([good(1), good(2, 12), { ...good(9), options: ['54', '55', '53', '60'] }]);
    const res = await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 5 });
    const body = res.body as { created: unknown[]; duplicates: number };
    assert.equal(body.duplicates, 2);
    assert.equal(body.created.length, 1, 'the corrected question 9 is new');
  });

  it('keeps a spend record and charges what the writer reported', async () => {
    const t = await signedIn(w, 'teacher');
    writer.script = () => result([good(40)], 100, 300);
    assert.equal((await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 1 })).status, 200);
    assert.equal(await spent(w, t.id), 400);
    const run = await w.db.first<{ requested: number; created: number; tokens: number; model: string; outcome: string }>(`SELECT * FROM authoring_runs WHERE user_id = $1`, [t.id]);
    assert.deepEqual([run?.requested, run?.created, run?.tokens, run?.outcome], [1, 1, 400, 'ok']);
    assert.match(run?.model ?? '', /^scripted:/);
  });

  it('stops a person at their daily allowance without calling the writer', async () => {
    const t = await signedIn(w, 'teacher');
    writer.script = () => result([], 100, 300);
    assert.equal((await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 1 })).status, 200);
    assert.equal((await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 1 })).status, 200);
    const before = writer.calls;
    const over = await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 1 });
    assert.equal(over.status, 429);
    assert.equal((over.body as { error: { code: string; message: string } }).error.code, 'quota_exceeded');
    assert.match((over.body as { error: { message: string } }).error.message, /question writer/);
    assert.equal(writer.calls, before);
  });

  it('refunds a writer that never started, and charges the reservation for one that stalls', async () => {
    const a = await signedIn(w, 'teacher');
    writer.script = () => Promise.reject(new AiError('model API answered 500'));
    assert.equal((await post(a.client, '/api/authoring/generate', { topicId: SURDS, count: 1 })).status, 503);
    assert.equal(await spent(w, a.id), 0);
    const b = await signedIn(w, 'teacher');
    writer.script = () => new Promise<WriteResult>(() => undefined); // ignores the deadline on purpose
    const started = Date.now();
    const res = await post(b.client, '/api/authoring/generate', { topicId: SURDS, count: 1 });
    assert.equal(res.status, 503);
    assert.ok(Date.now() - started < 8000, 'gave up at the deadline');
    assert.equal(await spent(w, b.id), 550, 'the reservation: 50 in + 500 out');
  });

  it('lets a teacher write a question, with the same checks', async () => {
    const t = await signedIn(w, 'teacher');
    const mine = { topicId: SURDS, ...good(50) };
    const res = await post(t.client, '/api/authoring/drafts', mine);
    assert.equal(res.status, 201);
    assert.equal((res.body as { source: string; createdByYou: boolean }).source, 'teacher');
    assert.equal((res.body as { createdByYou: boolean }).createdByYou, true);
    assert.equal((await post(t.client, '/api/authoring/drafts', mine)).status, 409, 'same question twice');
    assert.equal((await post(t.client, '/api/authoring/drafts', { topicId: SURDS, ...good(51), options: ['1', '1', '2', '3'] })).status, 422);
    assert.equal((await post(t.client, '/api/authoring/drafts', { topicId: SURDS, ...good(52), prompt: 'short' })).status, 422);
    assert.equal((await post(t.client, '/api/authoring/drafts', { topicId: SURDS, ...good(53), options: ['999', '1', '2', '3'] })).status, 422, 'wrong marked answer');
  });

  it('publishes a question only when a teacher approves it, and students can quiz once there are five', async () => {
    const t = await signedIn(w, 'teacher');
    const student = await signedIn(w, 'student');
    const topic = 'mathematics.ss2.compound-probability';
    const ids: string[] = [];
    for (let n = 1; n <= 5; n++) ids.push(((await post(t.client, '/api/authoring/drafts', { topicId: topic, ...good(n) })).body as { id: string }).id);
    assert.equal((await post(student.client, '/api/quizzes', { topicId: topic })).status, 404, 'pending questions are invisible');

    for (const [i, id] of ids.entries()) {
      const res = await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve', note: 'checked' });
      assert.equal(res.status, 200);
      assert.equal((res.body as { status: string }).status, 'approved');
      if (i < 4) assert.equal((await post(student.client, '/api/quizzes', { topicId: topic })).status, 404, `${i + 1} questions are not enough for a quiz`);
    }
    assert.equal((await post(t.client, `/api/authoring/drafts/${ids[0]}/review`, { decision: 'approve' })).status, 409, 'decided only once');
    assert.equal((await w.db.first<{ n: number }>(`SELECT count(*)::int AS n FROM questions WHERE topic_id = $1`, [topic]))?.n, 5);

    const topics = (await student.client.req('GET', '/api/quizzes/topics')).body as { topics: Array<{ id: string; name: string; subject: string }> };
    assert.deepEqual(topics.topics.find((x) => x.id === topic), { id: topic, name: 'Compound probability (SS 2)', subject: 'Mathematics', subjectScore: 70, tried: false, level: 'ss2', questions: 5, fresh: 5 });
    const quiz = await post(student.client, '/api/quizzes', { topicId: topic });
    assert.equal(quiz.status, 200);
    assert.match(JSON.stringify(quiz.body), /what is 6 multiplied by/);
  });

  it('files a question under the topic students already have, not a second copy of it', async () => {
    const t = await signedIn(w, 'teacher');
    const id = ((await post(t.client, '/api/authoring/drafts', { topicId: 'mathematics.ss3.chain-rule', ...good(200) })).body as { id: string }).id;
    assert.equal((await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve' })).status, 200);
    assert.equal((await w.db.first<{ topic_id: string }>('SELECT topic_id FROM questions WHERE id = $1', [`q-${id}`]))?.topic_id, 'chain-rule');
    const res = await t.client.req('GET', '/api/authoring/coverage?subject=mathematics&level=ss3');
    const row = (res.body as { topics: Array<{ topicId: string; questions: number; quizReady: boolean }> }).topics.find((r) => r.topicId === 'mathematics.ss3.chain-rule');
    assert.deepEqual([row?.questions, row?.quizReady], [7, true]);
  });

  it('lets the reviewer fix a question before approving, and checks it again', async () => {
    const t = await signedIn(w, 'teacher');
    const topic = 'mathematics.ss3.differentiation';
    const id = ((await post(t.client, '/api/authoring/drafts', { topicId: topic, ...good(61) })).body as { id: string }).id;
    const broken = await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve', edits: { options: ['999', '1', '2', '3'] } });
    assert.equal(broken.status, 422, 'an edit cannot break the numeric answer');
    assert.equal((await w.db.first<{ status: string }>(`SELECT status FROM question_drafts WHERE id = $1`, [id]))?.status, 'pending');
    assert.equal((await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve', edits: { prompt: 'short' } })).status, 422);
    const fixed = await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve', edits: { prompt: 'Corrected wording: what is 6 multiplied by 61?', explanation: 'Six times sixty-one is 366.', options: ['366', '367', '365', '372'] } });
    assert.equal(fixed.status, 200);
    const stored = await w.db.first<{ prompt: string; options: string[] }>(`SELECT prompt, options FROM questions WHERE id = $1`, [`q-${id}`]);
    assert.equal(stored?.prompt, 'Corrected wording: what is 6 multiplied by 61?');
    assert.deepEqual(stored?.options, ['366', '367', '365', '372']);
  });

  it('rejects with a note, and refuses unknown or malformed ids', async () => {
    const t = await signedIn(w, 'teacher');
    const id = ((await post(t.client, '/api/authoring/drafts', { topicId: SURDS, ...good(70) })).body as { id: string }).id;
    const res = await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'reject', note: 'Too easy for SS 1.' });
    assert.equal((res.body as { status: string; reviewNote: string }).status, 'rejected');
    assert.equal((res.body as { reviewNote: string }).reviewNote, 'Too easy for SS 1.');
    assert.equal((await w.db.first<{ n: number }>(`SELECT count(*)::int AS n FROM questions WHERE id = $1`, [`q-${id}`]))?.n, 0);
    assert.equal((await post(t.client, '/api/authoring/drafts/11111111-1111-4111-8111-111111111111/review', { decision: 'approve' })).status, 404);
    assert.equal((await post(t.client, '/api/authoring/drafts/not-an-id/review', { decision: 'approve' })).status, 404);
    assert.equal((await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'maybe' })).status, 422);
  });

  it('can take an approved question back out, and a topic that falls below five stops being offered', async () => {
    const t = await signedIn(w, 'teacher');
    const student = await signedIn(w, 'student');
    const topic = 'mathematics.jss1.decimals-and-approximation';
    const ids: string[] = [];
    for (let n = 1; n <= 5; n++) {
      const id = ((await post(t.client, '/api/authoring/drafts', { topicId: topic, ...good(80 + n) })).body as { id: string }).id;
      await post(t.client, `/api/authoring/drafts/${id}/review`, { decision: 'approve' });
      ids.push(id);
    }
    assert.equal((await post(student.client, '/api/quizzes', { topicId: topic })).status, 200);
    const pending = ((await post(t.client, '/api/authoring/drafts', { topicId: topic, ...good(99) })).body as { id: string }).id;
    assert.equal((await post(t.client, `/api/authoring/drafts/${pending}/withdraw`, {})).status, 409, 'only approved questions can be withdrawn');
    const res = await post(t.client, `/api/authoring/drafts/${ids[0]}/withdraw`, { note: 'Wrong answer found.' });
    assert.equal((res.body as { status: string }).status, 'withdrawn');
    const stillThere = await w.db.first<{ active: boolean }>(`SELECT active FROM questions WHERE id = $1`, [`q-${ids[0]}`]);
    assert.equal(stillThere?.active, false, 'kept on record, not deleted');
    const other = await signedIn(w, 'student');
    assert.equal((await post(other.client, '/api/quizzes', { topicId: topic })).status, 404, 'four questions are not enough');
    assert.equal((await post(t.client, `/api/authoring/drafts/${ids[0]}/withdraw`, {})).status, 409, 'withdrawn once');
  });

  it('shows which topics have questions and which have drafts waiting', async () => {
    const t = await signedIn(w, 'teacher');
    const res = await t.client.req('GET', '/api/authoring/coverage?subject=mathematics&level=ss1');
    const rows = (res.body as { topics: Array<{ topicId: string; name: string; level: string; questions: number; pending: number; quizReady: boolean }> }).topics;
    assert.ok(rows.length > 10);
    assert.ok(rows.every((r) => r.level === 'SS 1'));
    const surds = rows.find((r) => r.topicId === SURDS);
    assert.ok(surds && surds.pending > 0 && surds.questions === 0 && !surds.quizReady);
    const ready = await t.client.req('GET', '/api/authoring/coverage?subject=mathematics&level=jss1');
    assert.equal((ready.body as { topics: Array<{ topicId: string; quizReady: boolean }> }).topics.find((r) => r.topicId === 'mathematics.jss1.decimals-and-approximation')?.quizReady, false, 'withdrawn below five');
    assert.equal((await t.client.req('GET', '/api/authoring/coverage?level=ss9')).status, 422);
  });

  it('lets a teacher check the questions M3taLearn started with, and take a wrong one out', async () => {
    const t = await signedIn(w, 'teacher');
    const topicId = 'chemistry.ss2.gas-laws';
    const row = async () => ((await t.client.req('GET', '/api/authoring/coverage?subject=chemistry&level=ss2')).body as { topics: Array<{ topicId: string; questions: number; toCheck: number }> }).topics.find((r) => r.topicId === topicId);
    const list = async (id = topicId) => ((await t.client.req('GET', `/api/authoring/bank?topicId=${id}`)).body as { questions: Array<{ id: string; options: string[]; checked: boolean }> }).questions;
    const all = (await row())?.questions ?? 0;
    assert.ok(all >= 5);
    assert.equal((await row())?.toCheck, all);
    const [right, wrong] = await list();
    assert.ok(right && wrong && right.options.length === 4 && !right.checked);

    assert.equal((await post(t.client, `/api/authoring/bank/${right.id}`, { topicId, decision: 'confirm' })).status, 200);
    assert.equal((await post(t.client, `/api/authoring/bank/${wrong.id}`, { topicId, decision: 'withdraw', note: 'Two right answers' })).status, 200);
    assert.deepEqual([(await row())?.questions, (await row())?.toCheck], [all - 1, all - 2]);
    const now = await list();
    assert.equal(now.find((q) => q.id === right.id)?.checked, true);
    assert.ok(!now.some((q) => q.id === wrong.id));

    assert.equal((await post(t.client, `/api/authoring/bank/${wrong.id}`, { topicId, decision: 'confirm' })).status, 404, 'already out');
    assert.equal((await post(t.client, '/api/authoring/bank/nope', { topicId, decision: 'confirm' })).status, 404);
    assert.equal((await t.client.req('GET', '/api/authoring/bank?topicId=nope')).status, 422);
    assert.equal((await list('mathematics.ss2.matrices-and-determinants')).length, 6, 'the first topics are found under their curriculum name');
  });

  it('pages and filters the queue', async () => {
    const t = await signedIn(w, 'teacher');
    const all = (await t.client.req('GET', '/api/authoring/drafts?status=approved')).body as { drafts: unknown[]; pages: number; total: number };
    assert.ok(all.total >= 10 && all.drafts.length <= 20 && all.pages >= 1);
    const byTopic = (await t.client.req('GET', `/api/authoring/drafts?status=pending&topicId=${SURDS}`)).body as { drafts: Array<{ topicId: string }> };
    assert.ok(byTopic.drafts.length > 0 && byTopic.drafts.every((d) => d.topicId === SURDS));
    assert.equal((await t.client.req('GET', '/api/authoring/drafts?status=bogus')).status, 422);
    assert.equal((await t.client.req('GET', '/api/authoring/drafts?page=0')).status, 422);
  });

  it('shows "createdByYou" only to the person who made the draft', async () => {
    const a = await signedIn(w, 'teacher');
    const b = await signedIn(w, 'admin');
    const made = (await post(a.client, '/api/authoring/drafts', { topicId: SURDS, ...good(120) })).body as { id: string };
    const find = async (c: Client) => ((await c.req('GET', `/api/authoring/drafts?topicId=${SURDS}`)).body as { drafts: Array<{ id: string; createdByYou: boolean }> }).drafts.find((d) => d.id === made.id);
    assert.equal((await find(a.client))?.createdByYou, true);
    assert.equal((await find(b.client))?.createdByYou, false);
  });
});

describe('authoring: without an AI provider', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  it('says writing with AI is off, and still lets teachers write their own', async () => {
    const t = await signedIn(w, 'teacher');
    const res = await post(t.client, '/api/authoring/generate', { topicId: SURDS });
    assert.equal(res.status, 503);
    assert.match((res.body as { error: { message: string } }).error.message, /not switched on/);
    assert.equal((await post(t.client, '/api/authoring/drafts', { topicId: SURDS, ...good(1) })).status, 201);
  });
});

describe('authoring: the Claude API writer', () => {
  let server: Server;
  let url = '';
  const seen: Array<{ headers: Record<string, string | string[] | undefined>; body: { model: string; max_tokens: number; system: string; messages: Array<{ role: string; content: string }>; stream?: boolean } }> = [];
  let mode: 'ok' | 'fenced' | 'garbage' | 'error' | 'shape' = 'ok';
  const QUESTIONS = JSON.stringify({ questions: [good(1), { ...good(2), numeric: null }] });

  before(async () => {
    server = createServer((req, res) => {
      let raw = '';
      req.on('data', (c: Buffer) => (raw += c.toString()));
      req.on('end', () => {
        seen.push({ headers: req.headers, body: JSON.parse(raw) as (typeof seen)[number]['body'] });
        if (mode === 'error') {
          res.writeHead(529, { 'content-type': 'application/json' });
          res.end('{"error":{"message":"overloaded, key sk-test-secret"}}');
          return;
        }
        const text = mode === 'fenced' ? `\`\`\`json\n${QUESTIONS}\n\`\`\`` : mode === 'garbage' ? 'Sure! Here are some questions.' : mode === 'shape' ? '{"questions":"no"}' : QUESTIONS;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ content: [{ type: 'text', text }], usage: { input_tokens: 120, output_tokens: 340 } }));
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  const writer = (): AnthropicQuestionWriter => new AnthropicQuestionWriter(new AnthropicClient({ apiKey: 'sk-test-secret', baseUrl: url, model: 'test-model' }));
  const request: WriteRequest = { subject: 'Mathematics', level: 'SS 1', topic: 'Surds', difficulty: 'mixed', count: 2, maxOutputTokens: 777 };
  const signal = new AbortController().signal;

  it('sends the instructions as the system prompt and only curriculum names as the request', async () => {
    mode = 'ok';
    const out = await writer().write(request, signal);
    const call = seen.at(-1);
    assert.equal(call?.headers['x-api-key'], 'sk-test-secret');
    assert.equal(call?.headers['anthropic-version'], '2023-06-01');
    assert.equal(call?.body.model, 'test-model');
    assert.equal(call?.body.max_tokens, 777);
    assert.ok(!call?.body.stream, 'a plain request, not a stream');
    assert.match(call?.body.system ?? '', /CORRECT answer is ALWAYS FIRST/);
    assert.equal(call?.body.messages.length, 1);
    assert.equal(call?.body.messages[0]?.content, 'Subject: Mathematics\nLevel: SS 1\nTopic: Surds\nWrite 2 questions, a mix of difficulties 1, 2 and 3.');
    assert.equal(out.questions.length, 2);
    assert.deepEqual([out.inputTokens, out.outputTokens], [120, 340]);
  });

  it('reads JSON that arrives inside a code fence', async () => {
    mode = 'fenced';
    assert.equal((await writer().write(request, signal)).questions.length, 2);
  });

  it('fails clearly on a reply that is not in the agreed format, or on an API error, without echoing it', async () => {
    mode = 'garbage';
    await assert.rejects(writer().write(request, signal), (e: unknown) => e instanceof AiError && e.started);
    mode = 'shape';
    await assert.rejects(writer().write(request, signal), AiError);
    mode = 'error';
    await assert.rejects(writer().write(request, signal), (e: unknown) => {
      assert.ok(e instanceof AiError);
      assert.match(e.message, /529/);
      assert.ok(!e.message.includes('sk-test') && !e.message.includes('overloaded'));
      return !e.started;
    });
    await assert.rejects(new AnthropicQuestionWriter(new AnthropicClient({ apiKey: 'k', baseUrl: 'http://127.0.0.1:1', model: 'm' })).write(request, signal), AiError);
  });

  it('works end to end through the app, charging the tokens the API reported', async () => {
    mode = 'ok';
    const w = await startWorld({ TUTOR_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-test-secret', ANTHROPIC_BASE_URL: url, TUTOR_MODEL: 'test-model' });
    try {
      const t = await signedIn(w, 'teacher');
      const res = await post(t.client, '/api/authoring/generate', { topicId: SURDS, count: 2 });
      assert.equal(res.status, 200);
      assert.equal((res.body as { created: unknown[] }).created.length, 2);
      assert.equal(await spent(w, t.id), 460);
    } finally {
      await w.close();
    }
  });
});
