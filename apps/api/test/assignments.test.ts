import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { outcomeOf } from '../src/modules/classes/assignments.js';
import { signedIn, startWorld, type TestWorld } from './helpers.js';

let w: TestWorld;
before(async () => { w = await startWorld(); });
after(async () => w.close());

const inDays = (n: number): string => new Date(Date.now() + n * 86_400_000).toISOString();
type Person = Awaited<ReturnType<typeof signedIn>>;
interface Listed { id: string; topic: string; done: number; students: number; open: boolean; note: string }
interface Mine { id: string; topic: string; status: string; score: { correct: number; total: number } | null; ready: boolean; teacherName: string; className: string }

async function classWith(teacher: Person, students: Person[], subject = 'Mathematics') {
  const cls = (await teacher.client.post('/api/teacher/classes', { name: 'SS 2 Gold', subject })).body as { id: string; code: string };
  for (const s of students) assert.equal((await s.client.post('/api/classes/join', { code: cls.code })).status, 200);
  return cls;
}
const set = (t: Person, classId: string, topicId = 'matrices', dueAt = inDays(7), note = '') => t.client.post(`/api/teacher/classes/${classId}/assignments`, { topicId, dueAt, note });
const listed = async (t: Person, classId: string) => (await t.client.get(`/api/teacher/classes/${classId}/assignments`)).body['assignments'] as Listed[];
const mine = async (s: Person) => (await s.client.get('/api/assignments')).body['assignments'] as Mine[];
const finish = (studentId: string, percent: number, when = 'now()', topicId = 'matrices') =>
  w.db.query(`INSERT INTO quiz_attempts (user_id, topic_id, status, started_at, finished_at, correct, total, percent) VALUES ($1, $2, 'done', ${when}, ${when}, $3, 5, $4)`, [studentId, topicId, percent / 20, percent]);

describe('assignments', () => {
  it('follows one from the teacher setting it to a student really taking the quiz', async () => {
    const t = await signedIn(w, 'teacher', 'Mr Bello');
    const ada = await signedIn(w, 'student', 'Ada');
    const chidi = await signedIn(w, 'student', 'Chidi');
    // Far below the class level of the topic: the teacher's choice still wins.
    await w.db.query(`UPDATE users SET level = 'jss1' WHERE id = $1`, [ada.id]);
    const cls = await classWith(t, [ada, chidi]);
    const made = await set(t, cls.id, 'matrices', inDays(7), ' Before the test ');
    assert.equal(made.status, 200);

    const [todo] = await mine(ada);
    assert.ok(todo);
    assert.deepEqual([todo.topic, todo.status, todo.score, todo.ready, todo.teacherName, todo.className], ['Matrices', 'todo', null, true, 'Mr Bello', 'SS 2 Gold']);
    assert.equal((await ada.client.post('/api/quizzes', { topicId: 'matrices' })).status, 404, 'not a topic of their own level');
    let right = 0;
    let step = (await ada.client.post(`/api/assignments/${todo.id}/start`)).body as { quizId: string; question: { id: string; options: { id: string }[] } | null };
    const { quizId } = step;
    for (let i = 0; i < 5; i++) {
      const q = step.question;
      assert.ok(q);
      const out = await ada.client.post(`/api/quizzes/${quizId}/answer`, { questionId: q.id, optionId: q.options[0]?.id, ms: 5000 });
      assert.equal(out.status, 200);
      if (out.body['correct']) right += 1;
      step = { quizId, question: out.body['next'] as typeof q | null };
    }
    assert.equal((await mine(ada))[0]?.status, 'done');
    const [row] = await listed(t, cls.id);
    assert.deepEqual([row?.done, row?.students, row?.open, row?.note], [1, 2, true, 'Before the test']);
    const detail = (await t.client.get(`/api/teacher/assignments/${todo.id}`)).body['students'] as Array<{ name: string; status: string; score: unknown }>;
    assert.deepEqual(detail.map((s) => [s.name, s.status]), [['Chidi', 'todo'], ['Ada', 'done']], 'those who still have to do it come first');
    assert.deepEqual(detail[1]?.score, { correct: right, total: 5 }, 'the score the student was shown');
    assert.deepEqual(Object.keys(detail[0] ?? {}).sort(), ['doneAt', 'id', 'name', 'score', 'status']);
  });

  it('only counts quizzes on that topic, finished since it was set', async () => {
    const t = await signedIn(w, 'teacher');
    const s = await signedIn(w, 'student');
    const cls = await classWith(t, [s]);
    await finish(s.id, 100, `now() - interval '1 day'`);
    await set(t, cls.id);
    await finish(s.id, 100, 'now()', 'integration');
    assert.equal((await mine(s))[0]?.status, 'todo');
    await finish(s.id, 40);
    await finish(s.id, 80);
    assert.deepEqual([(await mine(s))[0]?.status, (await mine(s))[0]?.score], ['done', { correct: 4, total: 5 }]);
  });

  it('tells late from missing, and does not blame someone who joined after the date', async () => {
    const t = await signedIn(w, 'teacher');
    const [late, missing, after_] = [await signedIn(w, 'student', 'Late'), await signedIn(w, 'student', 'Missing'), await signedIn(w, 'student', 'After')];
    const cls = await classWith(t, [late, missing]);
    const id = (await set(t, cls.id)).body['id'] as string;
    await w.db.query(`UPDATE class_members SET joined_at = now() - interval '9 days' WHERE class_id = $1`, [cls.id]);
    await w.db.query(`UPDATE class_assignments SET created_at = now() - interval '8 days', due_at = now() - interval '1 day' WHERE id = $1`, [id]);
    await after_.client.post('/api/classes/join', { code: cls.code });
    await finish(late.id, 60);
    const detail = (await t.client.get(`/api/teacher/assignments/${id}`)).body['students'] as Array<{ name: string; status: string }>;
    assert.deepEqual(detail.map((s) => [s.name, s.status]), [['Missing', 'missing'], ['Late', 'late']]);
    assert.deepEqual(await mine(after_), []);
    assert.equal((await mine(missing))[0]?.status, 'missing');
    // More time makes the same work on time, and gives the others another chance.
    assert.equal((await t.client.req('PUT', `/api/teacher/assignments/${id}`, { dueAt: inDays(2) })).status, 200);
    assert.deepEqual([(await mine(late))[0]?.status, (await mine(missing))[0]?.status, (await mine(after_))[0]?.status], ['done', 'todo', 'todo']);
  });

  it('checks the topic and the date, and refuses the same quiz twice', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await classWith(t, []);
    const topics = (await t.client.get(`/api/teacher/classes/${cls.id}/topics`)).body['topics'] as Array<{ id: string; subject: string; level: string }>;
    assert.ok(topics.length > 3 && topics.every((x) => x.subject === 'Mathematics' && /^(JSS|SS) \d$/.test(x.level)));
    assert.equal((await set(t, cls.id, 'chemistry.ss2.gas-laws')).status, 422, 'another subject');
    assert.equal((await set(t, cls.id, 'nope')).status, 422);
    for (const bad of [inDays(-1), inDays(400), 'tomorrow']) assert.equal((await set(t, cls.id, 'matrices', bad)).status, 422, bad);
    assert.equal((await set(t, cls.id, 'matrices', inDays(1), 'n'.repeat(301))).status, 422);
    const twice = await Promise.all([set(t, cls.id), set(t, cls.id)]);
    assert.deepEqual(twice.map((r) => r.status).sort(), [200, 409]);
    const form = await classWith(t, [], 'All subjects');
    assert.equal((await set(t, form.id, 'chemistry.ss2.gas-laws')).status, 200);
  });

  it('belongs to its own teacher and its own class', async () => {
    const t = await signedIn(w, 'teacher');
    const other = await signedIn(w, 'teacher');
    const s = await signedIn(w, 'student');
    const outsider = await signedIn(w, 'student');
    const cls = await classWith(t, [s]);
    const id = (await set(t, cls.id)).body['id'] as string;
    const one = `/api/teacher/assignments/${id}`;
    const all = `/api/teacher/classes/${cls.id}/assignments`;
    for (const [who, status] of [[other, 404], [s, 403]] as const) {
      assert.equal((await who.client.get(all)).status, status);
      assert.equal((await who.client.get(`/api/teacher/classes/${cls.id}/topics`)).status, status);
      assert.equal((await who.client.post(all, { topicId: 'integration', dueAt: inDays(2) })).status, status);
      assert.equal((await who.client.get(one)).status, status);
      assert.equal((await who.client.req('PUT', one, { dueAt: inDays(2) })).status, status);
      assert.equal((await who.client.del(one)).status, status);
    }
    assert.equal((await t.client.get('/api/assignments')).status, 403);
    assert.equal((await outsider.client.post(`/api/assignments/${id}/start`)).status, 404);
    assert.equal((await s.client.post('/api/assignments/not-a-uuid/start')).status, 404);
    assert.deepEqual(await mine(outsider), []);
    await s.client.del(`/api/classes/${cls.id}`);
    assert.deepEqual(await mine(s), [], 'leaving the class takes its assignments away');
    assert.equal((await s.client.post(`/api/assignments/${id}/start`)).status, 404);
    assert.equal((await t.client.del(one)).status, 200);
    assert.deepEqual(await listed(t, cls.id), []);
  });

  it('says so when too few questions are left for the quiz', async () => {
    const t = await signedIn(w, 'teacher');
    const s = await signedIn(w, 'student');
    const cls = await classWith(t, [s], 'Chemistry');
    await set(t, cls.id, 'chemistry.ss2.gas-laws');
    await w.db.query(`UPDATE questions SET active = false WHERE topic_id = 'chemistry.ss2.gas-laws'`);
    const [a] = await mine(s);
    await w.db.query(`UPDATE questions SET active = true WHERE topic_id = 'chemistry.ss2.gas-laws'`);
    assert.equal(a?.ready, false);
  });
});

describe('what counts as done (pure)', () => {
  const day = (n: number) => new Date(Date.UTC(2026, 11, n));
  const a = { created_at: day(1), due_at: day(8) };
  it('goes by the first finished quiz for the date and the best one for the score', () => {
    assert.deepEqual(outcomeOf(a, [{ finishedAt: day(9), correct: 5, total: 5 }, { finishedAt: day(3), correct: 2, total: 5 }], day(10)), { status: 'done', score: { correct: 5, total: 5 }, doneAt: day(3).toISOString() });
    assert.equal(outcomeOf(a, [{ finishedAt: day(9), correct: 5, total: 5 }], day(10)).status, 'late');
    assert.equal(outcomeOf(a, [], day(8)).status, 'todo');
    assert.equal(outcomeOf(a, [], day(9)).status, 'missing');
  });
});
