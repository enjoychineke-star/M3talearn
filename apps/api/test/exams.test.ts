import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import type { Level } from '../src/platform/levels.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

interface Paper { id: string; secondsLeft: number; sections: { subject: string; from: number; count: number }[]; questions: { number: number; prompt: string; options: string[]; chosen: number | null }[] }
interface Review { result: { total: number; outOf: number; correct: number; answered: number; subjects: { subject: string; score: number }[]; revise: unknown[] }; questions: { prompt: string; options: string[]; chosen: number | null; correct: number; explanation: string }[] }
const SCIENCE = ['Mathematics', 'Physics', 'Chemistry'];

describe('JAMB practice', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
    await w.platform.loadQuestionBank();
  });
  after(async () => w.close());

  async function student(level: Level = 'ss3'): Promise<Client> {
    const { client } = await signedIn(w, 'student');
    await client.put('/api/me/level', { level });
    return client;
  }
  const start = async (c: Client, kind = 'short', subjects: unknown = SCIENCE) => c.post('/api/exams', { kind, subjects });
  /** Two questions can share their wording, so the choices tell them apart. */
  const keyOf = (q: { prompt: string; options: readonly string[] }): string => [q.prompt, ...[...q.options].sort()].join('|');
  const answersOf = async (paper: Paper): Promise<Map<string, string>> => {
    const rows = await w.db.query<{ prompt: string; options: string[] }>('SELECT prompt, options FROM questions WHERE prompt = ANY($1::text[])', [paper.questions.map((q) => q.prompt)]);
    return new Map(rows.map((r) => [keyOf(r), r.options[0] ?? '']));
  };

  it('is for SS 3, with three different JAMB subjects', async () => {
    const early = await student('ss2');
    assert.equal((await early.get('/api/exams')).body['open'], false);
    assert.equal((await start(early)).status, 403);
    const c = await student();
    for (const bad of [['Mathematics', 'Physics'], ['Mathematics', 'Mathematics', 'Physics'], ['Mathematics', 'Physics', 'Civic Education'], ['Mathematics', 'Physics', 'English Language'], 'x']) assert.equal((await start(c, 'short', bad)).status, 422, String(bad));
    assert.equal((await start(c, 'huge')).status, 422);
  });

  it('gives a full paper of 180 different questions, two hours, and no answers', async () => {
    const c = await student();
    const paper = (await start(c, 'full')).body['paper'] as Paper;
    assert.deepEqual(paper.sections.map((s) => [s.subject, s.count]), [['Use of English', 60], ['Mathematics', 40], ['Physics', 40], ['Chemistry', 40]]);
    assert.equal(paper.questions.length, 180);
    assert.equal(new Set(paper.questions.map(keyOf)).size, 180);
    assert.ok(paper.secondsLeft > 7190 && paper.secondsLeft <= 7200);
    assert.ok(paper.questions.every((q) => Object.keys(q).sort().join() === 'chosen,number,options,prompt' && q.options.length === 4));
    assert.equal((await start(c)).status, 409, 'one paper at a time');
  });

  it('keeps answers across a reload, lets them change, and marks out of 400', async () => {
    const c = await student();
    const paper = (await start(c)).body['paper'] as Paper;
    const right = await answersOf(paper);
    const save = (number: number, option: number | null) => c.put(`/api/exams/${paper.id}/answers`, { number, option });
    // All of the first section right, one wrong in the second, and one taken back.
    for (const q of paper.questions.slice(0, 15)) assert.equal((await save(q.number, q.options.indexOf(right.get(keyOf(q)) ?? ''))).status, 204);
    const q16 = paper.questions[15];
    await save(16, q16?.options.findIndex((o) => o !== right.get(keyOf(q16))) ?? 0);
    await save(17, 0);
    await save(17, null);
    assert.equal((await save(61, 0)).status, 409);
    const again = (await c.get('/api/exams/current')).body['paper'] as Paper;
    assert.deepEqual(again.questions.map((q) => q.prompt), paper.questions.map((q) => q.prompt));
    assert.notEqual(again.questions[15]?.chosen, null);
    assert.equal(again.questions[16]?.chosen, null);

    const other = await student();
    assert.equal((await other.put(`/api/exams/${paper.id}/answers`, { number: 1, option: 0 })).status, 409);
    assert.equal((await other.post(`/api/exams/${paper.id}/finish`)).status, 404);
    assert.equal((await c.get(`/api/exams/${paper.id}`)).status, 404, 'no answers before the end');

    const done = (await c.post(`/api/exams/${paper.id}/finish`)).body as unknown as Review;
    assert.deepEqual([done.result.total, done.result.outOf, done.result.correct, done.result.answered], [100, 400, 15, 16]);
    assert.ok(done.result.revise.length > 0);
    for (const q of done.questions) assert.equal(q.options[q.correct], right.get(keyOf(q)));
    assert.equal((await save(18, 0)).status, 409);
    assert.equal((await other.get(`/api/exams/${paper.id}`)).status, 404);
    const overview = (await c.get('/api/exams')).body;
    assert.equal((overview['history'] as { total: number }[])[0]?.total, 100);
    assert.equal(overview['current'], null);
    assert.equal((await c.get('/api/dashboard/overview')).status, 200);
  });

  it('gives a second paper with no question from the first', async () => {
    const c = await student();
    const first = (await start(c)).body['paper'] as Paper;
    await c.post(`/api/exams/${first.id}/finish`);
    const second = (await start(c)).body['paper'] as Paper;
    const seen = new Set(first.questions.map(keyOf));
    assert.equal(second.questions.filter((q) => seen.has(keyOf(q))).length, 0);
  });

  it('stops by itself when the time is up', async () => {
    const c = await student();
    const paper = (await start(c)).body['paper'] as Paper;
    await c.put(`/api/exams/${paper.id}/answers`, { number: 1, option: 0 });
    await w.db.query(`UPDATE exam_papers SET started_at = now() - interval '2 hours', ends_at = now() - interval '1 minute' WHERE id = $1`, [paper.id]);
    assert.equal((await c.put(`/api/exams/${paper.id}/answers`, { number: 2, option: 0 })).status, 409);
    assert.equal((await c.get('/api/exams/current')).body['paper'], null);
    assert.equal((await c.get(`/api/exams/${paper.id}`)).status, 200);
  });
});
