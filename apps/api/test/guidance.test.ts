import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SUBJECTS } from '../src/modules/curriculum/data.js';
import { COURSES, INTERESTS, STREAMS } from '../src/modules/guidance/data.js';
import { courseFits, streamFits } from '../src/modules/guidance/engine.js';
import { SHORT_LIST, studyTopics } from '../src/modules/quizzes/index.js';
import type { Level } from '../src/platform/levels.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

describe('guidance: the rules', () => {
  it('names only subjects that exist, and three JAMB subjects for every course', () => {
    const all = new Map(SUBJECTS.map((s) => [s.name, s]));
    for (const s of STREAMS) for (const name of s.signs) assert.ok(all.has(name), name);
    for (const c of COURSES) {
      for (const name of [...c.needs, ...(c.choose?.from ?? [])]) assert.equal(all.get(name)?.jamb, true, `${c.id}: ${name}`);
      assert.equal(c.needs.length + (c.choose?.count ?? 0), 3, c.id);
      assert.equal(new Set([...c.needs, ...(c.choose?.from ?? [])]).size, c.needs.length + (c.choose?.from.length ?? 0), c.id);
    }
    assert.equal(new Set(COURSES.map((c) => c.id)).size, COURSES.length);
  });

  it('says nothing when it knows nothing', () => {
    assert.ok(streamFits({}, {}).every((s) => s.fit === null && s.because.length === 0));
    assert.ok(courseFits({}, {}, null).every((c) => c.fit === null));
    // Liking something is not proof of being good at it: without a quiz the match stays modest.
    const keen = Object.fromEntries(INTERESTS.map((i) => [i.id, 2]));
    assert.ok([...streamFits(keen, {}), ...courseFits(keen, {}, null)].every((x) => (x.fit ?? 0) <= 70));
  });

  it('follows results and interests', () => {
    assert.equal(streamFits({ health: 2, build: 2, words: 0, business: 0 }, { Physics: 85, Chemistry: 80, 'Literature in English': 40 })[0]?.id, 'science');
    assert.equal(streamFits({ business: 2, money: 2, build: 0, words: 0 }, { 'Business Studies': 90 })[0]?.id, 'commercial');
    assert.equal(streamFits({ words: 2, argue: 2, creative: 1, numbers: 0, build: 0 }, {})[0]?.id, 'arts');
    const law = courseFits({ argue: 2, words: 2, society: 2 }, { 'Literature in English': 88, Government: 90, History: 80, 'English Language': 82, Physics: 30 }, null);
    assert.equal(law[0]?.id, 'law');
    assert.deepEqual(law[0]?.subjects, ['Literature in English', 'Government', 'History']);
  });

  it('puts courses the stream can lead to first, and says what is missing from the others', () => {
    const arts = new Set(SUBJECTS.filter((s) => s.tracks.includes('arts')).map((s) => s.name));
    const fits = courseFits({ health: 2 }, {}, arts);
    assert.deepEqual(fits[0]?.missing, []);
    assert.deepEqual(fits.find((c) => c.id === 'medicine')?.missing, ['Chemistry', 'Physics']);
  });
});

describe('what to study next', () => {
  const topic = (subject: string, level: string, n: number) => ({ id: `${subject}.${level}.t${n}`, name: `${subject} ${n}`, subject });
  it('leaves a short list alone, and picks from every subject in a long one', () => {
    const few = [topic('a', 'ss1', 1)];
    assert.equal(studyTopics({ topics: few, answers: {} }, 'ss2'), few);
    const topics = ['a', 'b', 'c'].flatMap((s) => ['ss1', 'ss2'].flatMap((l) => Array.from({ length: 15 }, (_, i) => topic(s, l, i))));
    assert.ok(topics.length > SHORT_LIST);
    const many = ['Agricultural Science', 'Basic Science', 'English Language', 'History', 'Mathematics', 'Social Studies'].flatMap((subject) => Array.from({ length: 12 }, (_, i) => ({ id: `${subject}.jss1.t${i}`, name: `t${i}`, subject })));
    assert.deepEqual(studyTopics({ topics: many, answers: {} }, 'jss1').slice(0, 6).map((t) => t.subject), ['Mathematics', 'English Language', 'Basic Science', 'Social Studies', 'Agricultural Science', 'History'], 'a new student begins with the main subjects');
    const picked = studyTopics({ topics, answers: { 'b.ss1.t9': { correct: 1, total: 5 }, 'b.ss1.t8': { correct: 5, total: 5 } } }, 'ss2');
    assert.deepEqual(picked.slice(0, 3).map((t) => t.id), ['a.ss2.t0', 'b.ss1.t9', 'c.ss2.t0']);
    assert.equal(picked.length, 12);
    assert.ok(!picked.some((t) => t.id === 'b.ss1.t8'));
  });
});

describe('guidance in the app', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
    await w.platform.loadQuestionBank();
  });
  after(async () => w.close());
  async function student(level: Level): Promise<Client> {
    const { client } = await signedIn(w, 'student');
    await client.put('/api/me/level', { level });
    return client;
  }

  it('lets JSS 3 choose a stream, and seniors choose courses', async () => {
    const junior = await student('jss1');
    assert.equal((await junior.put('/api/guidance/track', { track: 'science' })).status, 403);
    const c = await student('jss3');
    const all = Object.fromEntries(INTERESTS.map((i) => [i.id, i.tracks.some((t) => t === 'arts') ? 2 : 0]));
    const seen = (await c.put('/api/guidance/interests', { interests: all })).body;
    assert.equal((seen['streams'] as { id: string }[])[0]?.id, 'arts');
    assert.deepEqual(seen['courses'], []);
    assert.equal((await c.put('/api/guidance/track', { track: 'arts' })).body['track'], 'arts');
    assert.equal((await c.put('/api/guidance/courses', { courses: ['law'] })).status, 403);
    assert.equal((await c.put('/api/guidance/interests', { interests: { gambling: 2 } })).status, 422);
    assert.equal((await c.put('/api/guidance/interests', { interests: { words: 3 } })).status, 422);
    await c.put('/api/me/level', { level: 'ss3' });
    assert.deepEqual((await c.put('/api/guidance/courses', { courses: ['law', 'law'] })).body['chosen'], ['law']);
    assert.equal((await c.put('/api/guidance/courses', { courses: ['astrology'] })).status, 422);
    assert.equal((await c.get('/api/guidance')).body['track'], 'arts', 'remembered from JSS 3');
  });

  it('plans, suggests and lists only the subjects of the stream', async () => {
    const c = await student('ss2');
    const before = (await c.get('/api/dashboard/overview')).body as { focus: { subject: string }[]; subjects: { name: string }[]; practice: { topicsTotal: number } };
    assert.equal(new Set(before.focus.map((f) => f.subject)).size, 3, 'three different subjects');
    assert.ok(before.subjects.length <= 8);
    await c.put('/api/guidance/track', { track: 'commercial' });
    const taken = new Set(SUBJECTS.filter((s) => s.tracks.includes('commercial')).map((s) => s.name));
    const dash = (await c.get('/api/dashboard/overview')).body as typeof before;
    assert.ok(dash.practice.topicsTotal < before.practice.topicsTotal);
    assert.ok([...dash.focus.map((f) => f.subject), ...dash.subjects.map((s) => s.name)].every((s) => taken.has(s)));
    const focusId = ((await c.get('/api/dashboard/overview')).body['focus'] as { id: string }[])[0]?.id ?? '';
    assert.equal((await c.post(`/api/dashboard/focus/${focusId}`, { done: true })).status, 204);
    const plan = (await c.post('/api/planner/generate', { constraints: { days: [1, 2, 3, 4, 5, 6, 7], startTime: '16:00', sessionMinutes: 45 }, variation: 0 })).body as { days: { sessions: { subject: string }[] }[] };
    const planned = plan.days.flatMap((d) => d.sessions.map((s) => s.subject));
    assert.ok(planned.length > 0 && planned.every((s) => taken.has(s)), planned.join());
    assert.equal((await c.get('/api/analytics')).status, 200);
  });
});
