import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { topicSeeds } from '../src/modules/curriculum/data.js';
import { systemPrompt } from '../src/modules/tutor/anthropic-model.js';
import { examFor, levelOfTopicId, LEVELS, levelsFor, type Level } from '../src/platform/levels.js';
import { Client, PASSWORD, startWorld, uniqueEmail, type TestWorld } from './helpers.js';

describe('class levels: the rules', () => {
  it('shows a class its own year and the earlier years of the same stage', () => {
    assert.deepEqual(levelsFor('jss1'), ['jss1']);
    assert.deepEqual(levelsFor('jss3'), ['jss1', 'jss2', 'jss3']);
    assert.deepEqual(levelsFor('ss1'), ['ss1']);
    assert.deepEqual(levelsFor('ss3'), ['ss1', 'ss2', 'ss3']);
    assert.equal(levelsFor(null), null);
  });

  it('knows which exam a class is heading for', () => {
    assert.deepEqual(LEVELS.map(examFor), [null, null, 'BECE', 'WAEC', 'WAEC', 'WAEC']);
  });

  it('reads the class out of a curriculum id', () => {
    assert.equal(levelOfTopicId('physics.ss2.gas-laws'), 'ss2');
    assert.equal(levelOfTopicId('chain-rule'), null);
  });

  it('tells the tutor the class and the exam, and no grade-point averages', () => {
    assert.match(systemPrompt('ss3'), /SS 3.*WAEC/s);
    assert.doesNotMatch(systemPrompt('jss1'), /WAEC|BECE/);
    assert.doesNotMatch(systemPrompt(), /\bC?GPA\b/i);
  });
});

describe('class levels: in the app', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  let ip = 0;
  async function signUp(level: unknown): Promise<{ client: Client; status: number; body: Record<string, unknown> }> {
    const client = new Client(w.app, `10.77.0.${++ip}`);
    const res = await client.post('/api/auth/register', { name: 'Tobi Ade', email: uniqueEmail('level'), password: PASSWORD, ...(level === undefined ? {} : { level }) });
    return { client, status: res.status, body: res.body };
  }
  type Topic = { id: string; subject: string; tried: boolean };
  const topicsOf = async (c: Client): Promise<Topic[]> => (await c.get('/api/quizzes/topics')).body['topics'] as Topic[];

  it('leaves the class for the welcome form, and refuses one that does not exist', async () => {
    const { client, status, body } = await signUp(undefined);
    assert.equal(status, 201);
    assert.equal((body['user'] as { level: unknown }).level, null);
    assert.equal((await client.put('/api/me/level', { level: 'ss1' })).status, 204);
    assert.equal((await client.get('/api/me')).body['level'], 'ss1');
    for (const bad of ['university', 'ss4', null]) {
      const res = await signUp(bad);
      assert.equal(res.status, 422);
      assert.equal((res.body['error'] as { fields: Record<string, string> }).fields['level'], 'Choose your class.');
    }
  });

  it('gives every class at least two topics, all from its own stage', async () => {
    for (const level of LEVELS) {
      const { client } = await signUp(level);
      const topics = await topicsOf(client);
      assert.ok(topics.length >= 2, `${level} has ${topics.length} topics`);
      const allowed = levelsFor(level) as Level[];
      for (const t of topics) {
        const of = levelOfTopicId(t.id);
        if (of) assert.ok(allowed.includes(of), `${level} was shown ${t.id}`);
        else assert.equal(level.startsWith('ss'), true, `${level} was shown ${t.id}`);
        assert.equal(t.tried, false);
      }
    }
  });

  it('does not let a junior student open a senior quiz', async () => {
    const { client } = await signUp('jss1');
    assert.equal((await client.post('/api/quizzes', { topicId: 'integration' })).status, 404);
    assert.equal((await client.post('/api/quizzes', { topicId: 'mathematics.jss1.fractions' })).status, 200);
  });

  it('plans and suggests only topics from the class', async () => {
    const { client } = await signUp('jss1');
    const dash = await client.get('/api/dashboard/overview');
    assert.deepEqual((dash.body['focus'] as { id: string }[]).map((f) => levelOfTopicId(f.id)), ['jss1', 'jss1']);
    assert.equal((dash.body['practice'] as { exam: unknown }).exam, null);
    const plan = await client.post('/api/planner/generate', { constraints: { days: [1, 2, 3, 4, 5, 6], startTime: '16:00', sessionMinutes: 60 }, variation: 0 });
    assert.equal(plan.status, 200);
    assert.doesNotMatch(JSON.stringify(plan.body), /Chain Rule|Integration|Matrices/);
  });

  it('lets a student move class, and nobody else', async () => {
    const { client } = await signUp('ss1');
    const before = (await topicsOf(client)).length;
    assert.equal((await client.put('/api/me/level', { level: 'ss3' })).status, 204);
    assert.equal((await client.get('/api/me')).body['level'], 'ss3');
    assert.ok((await topicsOf(client)).length > before);
    assert.equal((await client.put('/api/me/level', { level: 'phd' })).status, 422);
    assert.equal((await new Client(w.app, '10.77.1.1').put('/api/me/level', { level: 'ss1' })).status, 401);
  });

  it('keeps the question bank sound', async () => {
    const known = new Set(topicSeeds().map((t) => t.id));
    const topics = await w.db.query<{ id: string }>("SELECT id FROM topics WHERE id LIKE '%.%'");
    assert.equal(topics.length, 12);
    for (const t of topics) assert.ok(known.has(t.id), `${t.id} is not in the curriculum`);
    const questions = await w.db.query<{ id: string; options: string[] }>('SELECT id, options FROM questions WHERE active');
    assert.equal(questions.length, 90);
    for (const q of questions) assert.equal(new Set(q.options).size, 4, q.id);
  });
});
