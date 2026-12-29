import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { TOPIC_NOTES } from '../src/modules/curriculum/data.js';
import { buildBank } from '../src/modules/quizzes/builder.js';
import { generated } from '../src/modules/quizzes/generators.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

const topics = [...TOPIC_NOTES.values()].map((t, position) => ({ id: t.id, name: t.name, subject: t.subjectName, level: t.level, position, facts: t.facts }));
const bank = buildBank(topics);

describe('the built-in questions', () => {
  it('are many, have ids of their own, and cover every topic', () => {
    assert.ok(bank.length > 9000, String(bank.length));
    assert.equal(new Set(bank.map((q) => q.id)).size, bank.length);
    const count = new Map<string, number>();
    for (const q of bank) count.set(q.topicId, (count.get(q.topicId) ?? 0) + 1);
    for (const t of topics) assert.ok((count.get(t.id) ?? 0) >= 8, `${t.id}: ${count.get(t.id) ?? 0}`);
  });

  it('have four different answers and an explanation, and fit the limits the pages use', () => {
    for (const q of bank) {
      assert.equal(new Set(q.options.map((o) => o.toLowerCase().replaceAll('$', '').trim())).size, 4, `${q.prompt} ${q.options.join(' | ')}`);
      assert.ok(q.options.every((o) => o.length > 0 && o.length <= 200), q.prompt);
      assert.ok(q.prompt.length >= 10 && q.prompt.length <= 600 && q.explanation.length >= 10, q.prompt);
      assert.ok(q.id.length <= 40);
      assert.doesNotMatch([q.prompt, q.explanation, ...q.options].join(' '), /undefined|NaN|Infinity|\[object/);
    }
  });

  it('are the same every time they are made', () => {
    assert.deepEqual(buildBank(topics), bank);
  });

  it('never ask the same question twice', () => {
    const seen = new Set<string>();
    for (const q of bank) {
      const key = `${q.topicId}|${q.prompt}|${q.options[0]}`;
      assert.ok(!seen.has(key), key);
      seen.add(key);
    }
  });

  it('get their sums right (checked again here from the words of the question)', () => {
    const all = generated();
    const check = (pattern: RegExp, solve: (...n: number[]) => number, atLeast: number): void => {
      let n = 0;
      for (const q of all) {
        const m = pattern.exec(q.prompt.replace(/(\d),(?=\d{3})/g, '$1'));
        if (!m) continue;
        n += 1;
        const answer = Number(q.options[0].replace(/,/g, '').replace(/^₦/, '').replace(/[^\d.-].*$/, ''));
        assert.ok(Math.abs(answer - solve(...m.slice(1).map(Number))) < 0.01, `${q.prompt} -> ${q.options[0]}`);
      }
      assert.ok(n >= atLeast, `${pattern}: ${n}`);
    };
    check(/^Find (\d+)% of (\d+)\.$/, (p, v) => ((p ?? 0) * (v ?? 0)) / 100, 8);
    check(/^Two angles of a triangle are (\d+)° and (\d+)°/, (a, b) => 180 - (a ?? 0) - (b ?? 0), 8);
    check(/starts at (\d+) m\/s and accelerates at (\d+) m\/s² for (\d+) s/, (u, a, t) => (u ?? 0) + (a ?? 0) * (t ?? 0), 8);
    check(/simple interest on ₦(\d+) for (\d+) years at (\d+)%/, (p, t, r) => ((p ?? 0) * (t ?? 0) * (r ?? 0)) / 100, 8);
    check(/Resistors of (\d+) Ω and (\d+) Ω are joined in parallel/, (a, b) => ((a ?? 0) * (b ?? 0)) / ((a ?? 0) + (b ?? 0)), 8);
    check(/object is (\d+) cm from a concave mirror of focal length (\d+) cm/, (u, f) => 1 / (1 / (f ?? 1) - 1 / (u ?? 1)), 8);
    check(/^Two sides of a triangle are (\d+) cm and (\d+) cm, and the angle between them is 60°/, (a, b) => Math.sqrt((a ?? 0) ** 2 + (b ?? 0) ** 2 - (a ?? 0) * (b ?? 0)), 8);
    check(/sample of (\d+) g has a half-life of (\d+) days. How much is left after (\d+) days/, (m, h, d) => (m ?? 0) / 2 ** ((d ?? 0) / (h ?? 1)), 8);
    check(/costs ₦(\d+), lasts (\d+) years and has a scrap value of ₦(\d+)/, (c, l, s) => ((c ?? 0) - (s ?? 0)) / (l ?? 1), 8);
    check(/^In how many ways can (\d) students be chosen from (\d)/, (b, a) => (b === 2 ? ((a ?? 0) * ((a ?? 0) - 1)) / 2 : ((a ?? 0) * ((a ?? 0) - 1) * ((a ?? 0) - 2)) / 6), 5);
  });
});

interface Q { id: string; number: number; prompt: string; options: { id: string; text: string }[] }

describe('long quizzes', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
    const loaded = await w.platform.loadQuestionBank();
    assert.equal(loaded.changed, true);
  });
  after(async () => w.close());

  const student = async (level: string) => {
    const s = await signedIn(w, 'student');
    assert.equal((await s.client.put('/api/me/level', { level })).status, 204);
    return s;
  };

  /** Answers every question with the first option shown, and returns the ids asked and the final result. */
  async function run(client: Client, body: object): Promise<{ ids: string[]; total: number; quizId: string; result: Record<string, unknown> }> {
    const start = await client.post('/api/quizzes', body);
    assert.equal(start.status, 200, JSON.stringify(start.body));
    const quizId = String(start.body['quizId']);
    const ids: string[] = [];
    let q = start.body['question'] as Q | null;
    let result: Record<string, unknown> | null = null;
    while (q) {
      ids.push(q.id);
      const res = await client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: 'a', ms: 9000 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      result = res.body['result'] as Record<string, unknown> | null;
      q = res.body['next'] as Q | null;
    }
    assert.ok(result);
    return { ids, total: Number(start.body['total']), quizId, result };
  }

  it('loads once, and does nothing the second time', async () => {
    assert.equal((await w.platform.loadQuestionBank()).changed, false);
  });

  it('asks 60 questions on a subject without repeating one, and none of them again in the next quiz', async () => {
    const { client } = await student('ss2');
    const a = await run(client, { subject: 'Mathematics', scope: 'class', length: 60 });
    assert.equal(a.total, 60);
    assert.equal(a.ids.length, 60);
    assert.equal(new Set(a.ids).size, 60);
    assert.equal((a.result['review'] as unknown[]).length, 60);
    const byTopic = a.result['byTopic'] as { total: number }[];
    assert.ok(byTopic.length >= 8, 'spread over the topics of the class');
    assert.equal(byTopic.reduce((n, t) => n + t.total, 0), 60);
    const b = await run(client, { subject: 'Mathematics', scope: 'class', length: 60 });
    assert.equal(b.ids.filter((id) => a.ids.includes(id)).length, 0, 'nothing repeated');
    const levels = await w.db.query<{ level: string }>('SELECT DISTINCT t.level FROM questions q JOIN topics t ON t.id = q.topic_id WHERE q.id = ANY($1::text[])', [[...a.ids, ...b.ids]]);
    assert.deepEqual(levels.map((l) => l.level), ['ss2']);
  });

  it('marks each question under its own topic', async () => {
    const { client, id } = await student('jss1');
    await run(client, { subject: 'Biology', scope: 'class', length: 20 });
    const history = await w.db.query<{ n: number }>("SELECT 1 AS n FROM quiz_attempts WHERE user_id = $1 AND topic_id = 'mix.biology'", [id]);
    assert.equal(history.length, 1);
    const analytics = await client.get('/api/analytics');
    const weak = analytics.body['weakConcepts'] as { concept: string }[];
    assert.ok(weak.length > 0 && weak.every((c) => !c.concept.includes('mixed topics')));
    const list = await client.get('/api/quizzes/topics');
    assert.ok((list.body['topics'] as { id: string }[]).every((t) => !t.id.startsWith('mix.')));
  });

  it('gives as many questions as there are when a topic has fewer than asked for', async () => {
    const { client } = await student('jss1');
    const topic = ((await client.get('/api/quizzes/topics')).body['topics'] as { id: string; questions: number; fresh: number }[]).find((t) => t.questions < 20);
    assert.ok(topic);
    assert.equal(topic.fresh, topic.questions);
    const r = await run(client, { topicId: topic.id, length: 60 });
    assert.equal(r.total, topic.questions);
    assert.equal(new Set(r.ids).size, topic.questions);
  });

  it('can be left and picked up again, and finished early after five answers', async () => {
    const { client } = await student('ss1');
    assert.deepEqual((await client.get('/api/quizzes/current')).body, { quiz: null });
    const start = await client.post('/api/quizzes', { subject: 'Physics', scope: 'stage', length: 40 });
    const quizId = String(start.body['quizId']);
    let q = start.body['question'] as Q;
    assert.equal((await client.post(`/api/quizzes/${quizId}/finish`)).status, 409);
    for (let i = 0; i < 6; i++) q = (await client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: 'b', ms: 5000 })).body['next'] as Q;
    const open = (await client.get('/api/quizzes/current')).body['quiz'] as { quizId: string; total: number; answered: number; topic: string; question: Q };
    assert.deepEqual([open.quizId, open.total, open.answered, open.topic], [quizId, 40, 6, 'Physics: mixed topics']);
    assert.deepEqual(open.question, q, 'the same question, with its answers in the same order');
    const other = await student('ss1');
    assert.equal((await other.client.post(`/api/quizzes/${quizId}/finish`)).status, 404);
    const done = await client.post(`/api/quizzes/${quizId}/finish`);
    assert.equal(done.status, 200);
    assert.equal((done.body['result'] as { total: number }).total, 6);
    assert.deepEqual((await client.get('/api/quizzes/current')).body, { quiz: null });
  });

  it('refuses lengths and subjects that do not exist', async () => {
    const { client } = await student('jss2');
    for (const length of [4, 61, 7.5, '20']) assert.equal((await client.post('/api/quizzes', { subject: 'Mathematics', length })).status, 422);
    assert.equal((await client.post('/api/quizzes', { subject: 'Astrology', length: 20 })).status, 404);
    assert.equal((await client.post('/api/quizzes', { subject: 'Accounting', length: 20 })).status, 404, 'not taken in JSS 2');
  });

  it('keeps a withdrawn question withdrawn, and retires questions that are no longer made', async () => {
    const id = bank[0]?.id ?? '';
    await w.db.query('UPDATE questions SET active = false WHERE id = $1', [id]);
    await w.db.query("INSERT INTO questions (id, topic_id, difficulty, prompt, options, explanation, source) SELECT 'n-old', topic_id, 1, 'old', options, 'old', 'built-in' FROM questions WHERE id = $1", [id]);
    await w.db.query("UPDATE quiz_bank_state SET fingerprint = 'something else'");
    assert.equal((await w.platform.loadQuestionBank()).changed, true);
    const rows = await w.db.query<{ id: string; active: boolean; source: string }>("SELECT id, active, source FROM questions WHERE id IN ($1, 'n-old') ORDER BY source", [id]);
    assert.deepEqual(rows, [{ id, active: false, source: 'built-in' }, { id: 'n-old', active: false, source: 'built-in-old' }]);
  });
});
