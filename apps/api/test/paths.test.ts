import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { SUBJECTS, TOPIC_NOTES, type Track } from '../src/modules/curriculum/data.js';
import { gradeOf, isCredit, type ExamRecord } from '../src/modules/exams/index.js';
import { advise, foundation, streamsFor } from '../src/modules/guidance/advice.js';
import { COURSES } from '../src/modules/guidance/data.js';
import { examYear } from '../src/modules/guidance/exam-year.js';
import type { Level } from '../src/platform/levels.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

const taking = (track: Track): string[] => SUBJECTS.filter((s) => s.tracks.includes(track)).map((s) => s.name);
const course = (id: string) => COURSES.find((c) => c.id === id) ?? null;
const ask = (dream: string | null, scores: Record<string, number>, test: ExamRecord['path'] extends infer P ? (P extends { scores: infer X } ? X : never) | null : never, testOpen = true) => advise({ dream: dream ? course(dream) : null, scores, test, taking, testOpen });

describe('the path advice', () => {
  it('knows a stream for every dream, and which JSS subjects each one grows from', () => {
    const junior = new Set([...TOPIC_NOTES.values()].filter((t) => t.level === 'jss3').map((t) => t.subjectName));
    for (const c of COURSES) {
      assert.ok(streamsFor(c, taking).length > 0, c.id);
      const roots = foundation(c, {}).map((f) => f.subject);
      assert.ok(roots.includes('English Language') && roots.length >= 2, c.id);
      for (const r of roots) assert.ok(junior.has(r), `${c.id}: ${r} is taught in JSS 3`);
    }
    assert.deepEqual(streamsFor(COURSES.find((c) => c.id === 'medicine')!, taking), ['science']);
    assert.deepEqual(streamsFor(COURSES.find((c) => c.id === 'law')!, taking), ['arts']);
  });

  it('asks for more before it compares, and names the Path Finder only when it is open', () => {
    assert.equal(ask(null, {}, null).state, 'start');
    assert.equal(ask('medicine', { Mathematics: 90 }, null).state, 'start');
    assert.ok(ask('medicine', {}, null).steps.some((s) => s.includes('Path Finder')));
    assert.ok(!ask('medicine', {}, null, false).steps.some((s) => s.includes('Path Finder')));
  });

  it('agrees when marks and dream point the same way, and never calls low marks strong', () => {
    const yes = ask('medicine', { 'Basic Science': 80, Mathematics: 72 }, { science: 83, arts: 50, commercial: 58 });
    assert.equal(yes.state, 'agree');
    assert.match(yes.text, /already strong/);
    const low = ask('medicine', { 'Basic Science': 35 }, { science: 42, arts: 25, commercial: 25 });
    assert.equal(low.state, 'agree');
    assert.doesNotMatch(low.text, /strong/);
    assert.ok(low.steps.includes('Raise Basic Science from 35% to at least 60%.'));
  });

  it('says so kindly when they differ, with what to raise and what is close to the dream', () => {
    const no = ask('medicine', { 'Basic Science': 40, 'English Language': 82, 'Social Studies': 80 }, { science: 33, arts: 83, commercial: 50 });
    assert.equal(no.state, 'differ');
    assert.match(no.text, /not a “no”/);
    assert.ok(no.steps.some((s) => s.includes('Basic Science from 40%')));
    assert.ok(no.near.length > 0 && !no.near.includes('Medicine and Surgery'));
    for (const name of no.near) assert.ok(streamsFor(COURSES.find((c) => c.name === name)!, taking).includes('arts'), name);
  });
});

describe('the exam year', () => {
  it('grades like WAEC', () => {
    assert.deepEqual([100, 75, 74, 70, 65, 60, 55, 50, 49, 45, 40, 39, 0].map(gradeOf), ['A1', 'A1', 'B2', 'B2', 'B3', 'C4', 'C5', 'C6', 'D7', 'D7', 'E8', 'F9', 'F9']);
    assert.deepEqual([isCredit('C6'), isCredit('D7')], [true, false]);
  });

  it('is ready only with five credits and every subject the course needs', () => {
    const w = (score: number) => ({ score, grade: gradeOf(score), papers: 1, finishedAt: '' });
    const subjects = taking('science');
    const four = { 'English Language': w(60), Mathematics: w(70), Physics: w(55), Chemistry: w(52) };
    const year = (waec: ExamRecord['waec']) => examYear({ subjects, record: { path: null, waec, jamb: null }, scores: {}, courses: COURSES.filter((c) => c.id === 'civil-engineering') });
    assert.equal(year(four).credits, 4);
    assert.equal(year(four).courses[0]?.ready, false);
    assert.equal(year({ ...four, Biology: w(50) }).courses[0]?.ready, true);
    assert.equal(year({ ...four, Physics: w(49), Biology: w(50), Geography: w(80) }).courses[0]?.ready, false);
    assert.ok(year({}).next.length === 3 && year({}).next.every((s) => ['Chemistry', 'English Language', 'Mathematics', 'Physics'].includes(s)), 'what the course needs comes first');
    assert.equal(year({ 'English Language': w(90), Mathematics: w(80), Physics: w(30) }).next[0], 'Chemistry', 'a needed subject never tried comes first');
  });
});

describe('Path Finder and WAEC papers in the app', () => {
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
  interface Paper { id: string; sections: { subject: string; from: number; count: number }[]; questions: { number: number; options: string[] }[] }
  /** Answers these question numbers right and the others wrong. */
  async function sit(c: Client, body: unknown, right: (number: number) => boolean) {
    const started = await c.post('/api/exams', body);
    assert.equal(started.status, 200, JSON.stringify(started.body));
    const paper = started.body['paper'] as Paper;
    const [row] = await w.db.query<{ items: { order: number[] }[] }>('SELECT items FROM exam_papers WHERE id = $1', [paper.id]);
    const answers = Object.fromEntries((row?.items ?? []).map((item, i) => [String(i + 1), item.order.indexOf(right(i + 1) ? 0 : 1)]));
    await w.db.query('UPDATE exam_papers SET answers = $2 WHERE id = $1', [paper.id, JSON.stringify(answers)]);
    return { paper, done: (await c.post(`/api/exams/${paper.id}/finish`)).body as { grade?: string; result: { total: number; subjects: { subject: string; score: number }[] } } };
  }

  it('takes a JSS 3 student from the Path Finder to a choice', async () => {
    for (const level of ['jss2', 'ss1', 'ss3'] as const) assert.equal((await (await student(level)).post('/api/exams', { kind: 'path' })).status, 403, level);
    const c = await student('jss3');
    assert.equal((await c.post('/api/exams', { kind: 'waec', subjects: ['Physics'] })).status, 403);
    assert.equal((await c.put('/api/guidance/dream', { dream: 'astrology', goal: '' })).status, 422);
    assert.equal((await c.put('/api/guidance/dream', { dream: 'law', goal: 'x'.repeat(201) })).status, 422);
    const first = (await c.put('/api/guidance/dream', { dream: 'law', goal: ' To help my town ' })).body['finder'] as { goal: string; test: unknown; advice: { state: string } };
    assert.deepEqual([first.goal, first.test, first.advice.state], ['To help my town', null, 'start']);

    const { paper, done } = await sit(c, { kind: 'path' }, (n) => n <= 12 || n > 30);
    assert.deepEqual(paper.sections, [{ subject: 'Science', from: 0, count: 12 }, { subject: 'Arts', from: 12, count: 12 }, { subject: 'Commercial', from: 24, count: 12 }]);
    assert.deepEqual(done.result.subjects.map((s) => s.score), [100, 0, 50]);
    const seen = (await c.get('/api/guidance')).body as { finder: { test: { scores: unknown }; advice: { state: string } }; streams: { id: string; because: string[] }[] };
    assert.deepEqual(seen.finder.test.scores, { science: 100, arts: 0, commercial: 50 });
    assert.equal(seen.finder.advice.state, 'differ');
    assert.equal(seen.streams[0]?.id, 'science');
    assert.ok(seen.streams.find((s) => s.id === 'arts')?.because.includes('It leads to your dream: Law.'));
    assert.equal((await c.put('/api/guidance/track', { track: 'arts' })).body['track'], 'arts', 'the student decides');

    await c.put('/api/me/level', { level: 'ss1' });
    const later = (await c.get('/api/guidance')).body;
    assert.deepEqual(later['chosen'], ['law'], 'the dream starts the list of courses');
    assert.equal(later['finder'], null);
  });

  it('does not judge a student by a paper left mostly blank', async () => {
    const c = await student('jss3');
    const paper = (await c.post('/api/exams', { kind: 'path' })).body['paper'] as Paper;
    await c.post(`/api/exams/${paper.id}/finish`);
    assert.equal(((await c.get('/api/guidance')).body['finder'] as { test: unknown }).test, null);
  });

  it('has a full WAEC paper in every senior subject', async () => {
    const c = await student('ss3');
    const { subjects } = (await c.get('/api/exams')).body['waec'] as { subjects: string[] };
    assert.ok(subjects.length >= 18 && !subjects.includes('Basic Science'), subjects.join());
    const counts = await w.db.query<{ subject: string; n: number }>(`SELECT t.subject, count(*)::int AS n FROM questions q JOIN topics t ON t.id = q.topic_id WHERE q.active AND t.level LIKE 'ss%' GROUP BY 1`);
    for (const s of subjects) assert.ok((counts.find((x) => x.subject === s)?.n ?? 0) >= 50, s);
  });

  it('gives grades, dates and a target to an SS 3 student only', async () => {
    assert.equal((await (await student('ss2')).get('/api/guidance/exam-year')).status, 403);
    const c = await student('ss3');
    for (const subjects of [[], ['Physics', 'Chemistry'], ['Basic Science'], ['Magic']]) assert.equal((await c.post('/api/exams', { kind: 'waec', subjects })).status, 422);
    await c.put('/api/guidance/track', { track: 'science' });
    await c.put('/api/guidance/courses', { courses: ['medicine'] });
    const { paper, done } = await sit(c, { kind: 'waec', subjects: ['Physics'] }, (n) => n <= 34);
    assert.equal(paper.questions.length, 50);
    assert.deepEqual([done.result.total, done.grade], [68, 'B3']);
    assert.equal(((await c.get('/api/exams')).body['history'] as { grade: string }[])[0]?.grade, 'B3');

    const bad = [{ waecOn: '2027-02-30' }, { waecOn: 'soon' }, { jambTarget: 401 }, { jambTarget: 99 }];
    for (const b of bad) assert.equal((await c.put('/api/guidance/exam-year', { waecOn: null, jambOn: null, jambTarget: null, ...b })).status, 422, JSON.stringify(b));
    const year = (await c.put('/api/guidance/exam-year', { waecOn: '2027-05-04', jambOn: null, jambTarget: 280 })).body as { goals: unknown; credits: number; subjects: { subject: string; grade: string | null }[]; courses: { name: string; ready: boolean; subjects: { subject: string; credit: boolean }[] }[]; next: string[] };
    assert.deepEqual(year.goals, { waecOn: '2027-05-04', jambOn: null, jambTarget: 280 });
    assert.equal(year.credits, 1);
    assert.equal(year.subjects.find((s) => s.subject === 'Physics')?.grade, 'B3');
    assert.ok(!year.subjects.some((s) => s.subject === 'Commerce'), 'only their stream');
    assert.deepEqual(year.courses[0]?.subjects.map((s) => [s.subject, s.credit]), [['English Language', false], ['Mathematics', false], ['Biology', false], ['Chemistry', false], ['Physics', true]]);
    assert.ok(!year.next.includes('Physics'));
    assert.deepEqual((await c.get('/api/guidance')).body['chosen'], ['medicine'], 'saving one thing leaves the rest alone');
  });
});
