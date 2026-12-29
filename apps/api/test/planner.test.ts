import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { allocate, generatePlan, sequence, type Constraints, type GenerateInput, type TopicInfo } from '../src/modules/planner/generator.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

const TOPICS: TopicInfo[] = [
  { id: 'chain-rule', name: 'Chain Rule', subject: 'Calculus' },
  { id: 'integration', name: 'Integration', subject: 'Calculus' },
  { id: 'matrices', name: 'Matrices', subject: 'Algebra' },
];
const WEEKDAYS: Constraints = { days: [1, 2, 3, 4, 5, 6], startTime: '08:00', sessionMinutes: 60 };
// 2026-11-04 is a Wednesday.
const WED_EARLY = new Date('2026-11-04T07:00:00Z');

function input(over: Partial<GenerateInput> = {}): GenerateInput {
  return {
    constraints: WEEKDAYS,
    variation: 0,
    now: WED_EARLY,
    timeZone: 'UTC',
    topics: TOPICS,
    subjectScores: { Calculus: 55, Algebra: 90 },
    defaultScore: 70,
    topicAnswers: {},
    ...over,
  };
}

const sessionsOf = (plan: ReturnType<typeof generatePlan>) => plan.days.flatMap((d) => d.sessions.map((s) => ({ date: d.date, ...s })));

describe('planner: the generator', () => {
  it('splits sessions by weight and never leaves a topic out when there is room', () => {
    const counts = allocate(6, [3, 1, 1, 1]);
    assert.equal(counts.reduce((a, b) => a + b, 0), 6);
    assert.ok(counts.every((c) => c >= 1));
    assert.deepEqual(allocate(0, [1, 2]), [0, 0]);
    assert.deepEqual(allocate(5, []), []);
    assert.equal(allocate(2, [1, 1, 1]).reduce((a, b) => a + b, 0), 2);
  });

  it('keeps a topic off two days in a row when something else is left', () => {
    const order = sequence([3, 2, 1]);
    assert.equal(order.length, 6);
    for (let i = 1; i < order.length; i++) assert.notEqual(order[i], order[i - 1]);
    assert.deepEqual(sequence([2]), [0, 0], 'only one topic: repeats are unavoidable');
  });

  it('plans only the days still ahead, in the week that contains today', () => {
    const plan = generatePlan(input());
    assert.equal(plan.weekStart, '2026-11-02');
    assert.equal(plan.days.length, 7);
    assert.deepEqual(plan.days.map((d) => d.label), ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']);
    assert.deepEqual(sessionsOf(plan).map((s) => s.date), ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07']);
    const first = sessionsOf(plan)[0];
    assert.deepEqual([first?.start, first?.end, first?.minutes], ['08:00', '09:00', 60]);
    assert.equal(first?.tasks.reduce((sum, t) => sum + t.minutes, 0), 60);
  });

  it('skips today once its start time has passed, and uses the student\'s own clock', () => {
    const late = generatePlan(input({ now: new Date('2026-11-04T09:00:00Z') }));
    assert.equal(sessionsOf(late)[0]?.date, '2026-11-05');
    // 23:30 in Lagos on Tuesday is still Tuesday there but already Tuesday 22:30 UTC: the start time check follows Lagos.
    const lagos = generatePlan(input({ now: new Date('2026-11-03T22:30:00Z'), timeZone: 'Africa/Lagos' }));
    assert.equal(lagos.weekStart, '2026-11-02');
    assert.equal(sessionsOf(lagos)[0]?.date, '2026-11-04', 'it is 23:30 Tuesday in Lagos, so Tuesday 08:00 has passed');
  });

  it('rolls to next week when nothing is left this week', () => {
    const plan = generatePlan(input({ now: new Date('2026-11-08T20:00:00Z') })); // Sunday evening
    assert.equal(plan.weekStart, '2026-11-09');
    assert.equal(sessionsOf(plan).length, 6);
    const none = generatePlan(input({ constraints: { ...WEEKDAYS, days: [7] }, now: new Date('2026-11-08T20:00:00Z') }));
    assert.equal(none.weekStart, '2026-11-09', 'next Sunday is not this week, so the plan rolls on');
  });

  it('gives the weakest subject the most sessions, marked high priority', () => {
    const plan = generatePlan(input({ now: new Date('2026-11-02T05:00:00Z'), constraints: { ...WEEKDAYS, days: [1, 2, 3, 4, 5, 6, 7] } }));
    const all = sessionsOf(plan);
    const calculus = all.filter((s) => s.topic.subject === 'Calculus');
    const algebra = all.filter((s) => s.topic.subject === 'Algebra');
    assert.ok(calculus.length > algebra.length);
    assert.ok(calculus.every((s) => s.priority === 'high'));
    assert.ok(algebra.every((s) => s.priority === 'normal'));
    assert.match(plan.reasons[0] ?? '', /Calculus is your weakest subject \(55%\)/);
    assert.ok(plan.reasons.some((r) => r.includes('No topic appears on two days in a row')));
    for (let i = 1; i < all.length; i++) assert.notEqual(all[i]?.topic.id, all[i - 1]?.topic.id);
  });

  it('does not call a subject the weakest or the strongest when they are level', () => {
    const plan = generatePlan(input({ subjectScores: { Calculus: 70, Algebra: 70 } }));
    assert.match(plan.reasons[0] ?? '', /Your subjects are level at 70%/);
    assert.ok(!plan.reasons.some((r) => r.includes('strongest')));
  });

  it('does not claim to know a subject the student has not been quizzed on', () => {
    const none = generatePlan(input({ subjectScores: {} }));
    assert.match(none.reasons[0] ?? '', /You have not taken a quiz yet/);
    const one = generatePlan(input({ subjectScores: { Calculus: 40 } }));
    assert.match(one.reasons[0] ?? '', /Calculus is the only subject you have taken a quiz in \(40%\)/);
    assert.match(one.reasons[1] ?? '', /not taken a quiz in 1 other subject yet/);
    for (const plan of [none, one]) {
      assert.ok(sessionsOf(plan).every((s) => s.priority === 'normal'), 'nothing is marked weakest');
      assert.doesNotMatch(plan.reasons.join(' '), /70%|weakest|strongest/);
    }
  });

  it('mixes subjects through a short week, and does not call past days rest days', () => {
    const topics = ['Biology', 'Chemistry', 'Physics'].flatMap((subject) => [1, 2, 3, 4].map((n) => ({ id: `${subject}-${String(n)}`, name: `${subject} ${String(n)}`, subject })));
    const plan = generatePlan(input({ topics, subjectScores: {} })); // Wednesday to Saturday
    assert.deepEqual(sessionsOf(plan).map((s) => s.topic.id), ['Biology-1', 'Chemistry-1', 'Physics-1', 'Biology-2']);
    assert.ok(plan.reasons.includes('1 day is left free for rest or catching up.'), 'Sunday; Monday and Tuesday have gone');
    assert.deepEqual(sequence([2, 1, 1, 1]), [0, 1, 2, 3, 0], 'a repeat comes as late as it can');
  });

  it('weighs a topic by its own accuracy once there are enough answers', () => {
    const plain = generatePlan(input({ subjectScores: { Calculus: 70, Algebra: 70 }, now: new Date('2026-11-02T05:00:00Z') }));
    const hard = generatePlan(input({ subjectScores: { Calculus: 70, Algebra: 70 }, topicAnswers: { integration: { correct: 1, total: 10 } }, now: new Date('2026-11-02T05:00:00Z') }));
    const count = (p: typeof plain, id: string): number => sessionsOf(p).filter((s) => s.topic.id === id).length;
    assert.ok(count(hard, 'integration') > count(plain, 'integration'));
    const few = generatePlan(input({ subjectScores: { Calculus: 70, Algebra: 70 }, topicAnswers: { integration: { correct: 0, total: 3 } }, now: new Date('2026-11-02T05:00:00Z') }));
    assert.equal(count(few, 'integration'), count(plain, 'integration'), 'three answers are not enough to go on');
  });

  it('"regenerate" gives a different arrangement', () => {
    const topics = (v: number): string[] => sessionsOf(generatePlan(input({ variation: v, subjectScores: { Calculus: 70, Algebra: 70 } }))).map((s) => s.topic.id);
    assert.notDeepEqual(topics(0), topics(1));
    assert.deepEqual(topics(0), topics(0), 'same input, same plan');
    assert.deepEqual(topics(0), topics(3), 'it rotates through the topics');
  });

  it('leaves days that already have a kept session alone, and says so when nothing is left', () => {
    const plan = generatePlan(input({ occupiedDays: ['2026-11-05'] }));
    assert.ok(!sessionsOf(plan).some((s) => s.date === '2026-11-05'));
    const empty = generatePlan(input({ topics: [] }));
    assert.equal(sessionsOf(empty).length, 0);
    assert.match(empty.summary, /no study days left/);
    assert.deepEqual(empty.reasons, []);
  });

  it('builds longer sessions with a learning block', () => {
    const plan = generatePlan(input({ constraints: { ...WEEKDAYS, sessionMinutes: 90 } }));
    const tasks = sessionsOf(plan)[0]?.tasks ?? [];
    assert.deepEqual(tasks.map((t) => t.kind), ['learn', 'questions', 'revision']);
    assert.equal(sessionsOf(plan)[0]?.end, '09:30');
  });
});

describe('planner: endpoints and the dashboard', () => {
  let w: TestWorld;
  type Json = Record<string, unknown>;
  const WED = Date.parse('2026-11-04T07:00:00Z');
  before(async () => {
    w = await startWorld();
    w.setNow(WED);
  });
  after(async () => {
    w.setNow(undefined);
    await w.close();
  });

  const body = { constraints: { days: [1, 2, 3, 4, 5, 6], startTime: '08:00', sessionMinutes: 60 }, variation: 0 };
  const sessionsIn = (plan: Json): Array<Json & { date: string }> =>
    (plan['days'] as Array<{ date: string; sessions: Json[] }>).flatMap((d) => d.sessions.map((s) => ({ date: d.date, ...s })));

  it('is for signed-in students only', async () => {
    const t = await signedIn(w, 'teacher');
    for (const [method, url] of [['get', '/api/planner/current'], ['post', '/api/planner/generate']] as const) {
      assert.equal((await new Client(w.app)[method](url, body)).status, 401, url);
      assert.equal((await t.client[method](url, body)).status, 403, url);
    }
    assert.equal((await t.client.post('/api/planner/sessions/00000000-0000-4000-8000-000000000000', { done: true })).status, 403);
  });

  it('has no plan until one is made, then makes and keeps one', async () => {
    const s = await signedIn(w, 'student');
    assert.equal((await s.client.get('/api/planner/current')).status, 404);
    const made = await s.client.post('/api/planner/generate?tz=UTC', body);
    assert.equal(made.status, 200, JSON.stringify(made.body));
    const plan = made.body;
    assert.equal(plan['weekStart'], '2026-11-02');
    assert.ok(typeof plan['id'] === 'string' && !Number.isNaN(Date.parse(plan['generatedAt'] as string)));
    assert.deepEqual(plan['constraints'], { days: [1, 2, 3, 4, 5, 6], startTime: '08:00', sessionMinutes: 60 });
    assert.equal((plan['days'] as unknown[]).length, 7);
    const all = sessionsIn(plan);
    assert.deepEqual(all.map((x) => x.date), ['2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07']);
    assert.ok(all.every((x) => typeof x['id'] === 'string' && x['done'] === false && x['start'] === '08:00' && x['end'] === '09:00'));
    assert.equal(new Set(all.map((x) => x['id'])).size, all.length);
    const again = await s.client.get('/api/planner/current?tz=UTC');
    assert.equal(again.status, 200);
    assert.deepEqual(again.body, plan, 'reading it back gives the same plan');
  });

  it('checks what it is given', async () => {
    const s = await signedIn(w, 'student');
    const bad = (over: Json): Promise<{ status: number }> => s.client.post('/api/planner/generate', { ...body, ...over });
    assert.equal((await bad({ constraints: { ...body.constraints, days: [] } })).status, 422);
    assert.equal((await bad({ constraints: { ...body.constraints, days: [0, 8] } })).status, 422);
    assert.equal((await bad({ constraints: { ...body.constraints, startTime: '04:30' } })).status, 422);
    assert.equal((await bad({ constraints: { ...body.constraints, startTime: '22:00' } })).status, 422);
    assert.equal((await bad({ constraints: { ...body.constraints, startTime: '8:00' } })).status, 422);
    assert.equal((await bad({ constraints: { ...body.constraints, sessionMinutes: 50 } })).status, 422);
    assert.equal((await bad({ variation: -1 })).status, 422);
    assert.equal((await bad({ variation: 1.5 })).status, 422);
    assert.equal((await s.client.post('/api/planner/generate', {})).status, 422);
    assert.equal((await s.client.post('/api/planner/generate?tz=Not/AZone', body)).status, 200, 'an unknown zone falls back to UTC');
  });

  it('ticks a session and un-ticks it; other students\' sessions are "not found"', async () => {
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    const plan = (await a.client.post('/api/planner/generate', body)).body;
    const id = sessionsIn(plan)[0]?.['id'] as string;
    assert.equal((await a.client.post(`/api/planner/sessions/${id}`, { done: true })).status, 204);
    assert.equal(sessionsIn((await a.client.get('/api/planner/current')).body)[0]?.['done'], true);
    assert.equal((await a.client.post(`/api/planner/sessions/${id}`, { done: false })).status, 204);
    assert.equal(sessionsIn((await a.client.get('/api/planner/current')).body)[0]?.['done'], false);
    assert.equal((await b.client.post(`/api/planner/sessions/${id}`, { done: true })).status, 404);
    assert.equal((await a.client.post('/api/planner/sessions/not-a-uuid', { done: true })).status, 404);
    assert.equal((await a.client.post('/api/planner/sessions/00000000-0000-4000-8000-000000000000', { done: true })).status, 404);
    assert.equal((await a.client.post(`/api/planner/sessions/${id}`, { done: 'yes' })).status, 422);
    assert.equal((await b.client.get('/api/planner/current')).status, 404, 'b has no plan of their own');
  });

  it('regenerating keeps what has already been done and gives the rest a new arrangement', async () => {
    const s = await signedIn(w, 'student');
    w.setNow(Date.parse('2026-11-02T07:00:00Z')); // Monday morning
    const first = (await s.client.post('/api/planner/generate', { ...body, constraints: { ...body.constraints, days: [1, 2, 3, 4, 5] } })).body;
    const monday = sessionsIn(first)[0] as Json & { date: string };
    const tuesday = sessionsIn(first)[1] as Json & { date: string };
    assert.equal(monday.date, '2026-11-02');
    await s.client.post(`/api/planner/sessions/${monday['id'] as string}`, { done: true });
    w.setNow(Date.parse('2026-11-04T12:00:00Z')); // Wednesday noon: Monday and Tuesday are over, Wednesday 08:00 has passed
    const second = (await s.client.post('/api/planner/generate', { ...body, constraints: { ...body.constraints, days: [1, 2, 3, 4, 5] }, variation: 1 })).body;
    const sessions = sessionsIn(second);
    assert.deepEqual(sessions.map((x) => x.date), ['2026-11-02', '2026-11-03', '2026-11-05', '2026-11-06']);
    assert.equal(sessions[0]?.['id'], monday['id'], 'the same session, so an open page can still tick it');
    assert.equal(sessions[0]?.['done'], true);
    assert.equal(sessions[1]?.['id'], tuesday['id']);
    assert.equal(sessions[1]?.['done'], false);
    assert.equal(w.db && (await w.db.first<{ n: number }>('SELECT count(*) AS n FROM study_plans WHERE user_id = $1', [s.id]))?.n, 1, 'one plan per week');
    w.setNow(WED);
  });

  it('a late Sunday plan is for next week, and does not touch this week\'s', async () => {
    const s = await signedIn(w, 'student');
    const thisWeek = (await s.client.post('/api/planner/generate', body)).body;
    w.setNow(Date.parse('2026-11-08T20:00:00Z'));
    const next = (await s.client.post('/api/planner/generate', body)).body;
    assert.equal(next['weekStart'], '2026-11-09');
    assert.notEqual(next['id'], thisWeek['id']);
    assert.equal(((await s.client.get('/api/planner/current')).body)['id'], next['id'], 'the newest plan is the one shown');
    assert.equal((await w.db.first<{ n: number }>('SELECT count(*) AS n FROM study_plans WHERE user_id = $1', [s.id]))?.n, 2);
    w.setNow(WED);
  });

  it('slows down a script that keeps making plans', async () => {
    const s = await signedIn(w, 'student');
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await s.client.post('/api/planner/generate', { ...body, variation: i })).status;
    assert.equal(last, 429);
  });

  describe('the dashboard follows the plan', () => {
    it('shows today\'s sessions as the focus list, and ticking one saves it in the plan', async () => {
      const s = await signedIn(w, 'student');
      const before = (await s.client.get('/api/dashboard/overview?tz=UTC')).body;
      assert.ok((before['focus'] as Json[]).every((f) => f['id'] !== undefined), 'without a plan it falls back to the weakest topics');
      assert.equal(new Set((before['focus'] as Json[]).map((f) => f['id'])).size, 3, 'three different topics');

      const plan = (await s.client.post('/api/planner/generate?tz=UTC', body)).body;
      const today = sessionsIn(plan)[0] as Json & { date: string };
      assert.equal(today.date, '2026-11-04');
      const overview = (await s.client.get('/api/dashboard/overview?tz=UTC')).body;
      assert.deepEqual(overview['focus'], [{ id: today['id'], topic: today['topic'], subject: today['subject'], minutes: 60, done: false }]);
      assert.equal((overview['studyToday'] as Json)['minutes'], 0);

      assert.equal((await s.client.post(`/api/dashboard/focus/${today['id'] as string}?tz=UTC`, { done: true })).status, 204);
      const after = (await s.client.get('/api/dashboard/overview?tz=UTC')).body;
      assert.equal(((after['focus'] as Json[])[0] as Json)['done'], true);
      assert.equal(sessionsIn((await s.client.get('/api/planner/current')).body)[0]?.['done'], true, 'the planner page shows the same tick');
      assert.deepEqual(after['studyToday'], { minutes: 60, deltaMinutes: 60 });
      assert.deepEqual(after['streak'], { days: 1, deltaWeek: 1 });
      assert.equal(((after['weekly'] as Json[])[6] as Json)['minutes'], 60);
      const analytics = (await s.client.get('/api/analytics?tz=UTC')).body;
      const heat = ((analytics['heatmap'] as Json)['days'] as Json[]).find((d) => d['date'] === '2026-11-04');
      assert.equal(heat?.['minutes'], 60);
    });

    it('does not let someone tick another student\'s session through the dashboard', async () => {
      const a = await signedIn(w, 'student');
      const b = await signedIn(w, 'student');
      const plan = (await a.client.post('/api/planner/generate?tz=UTC', body)).body;
      const id = sessionsIn(plan)[0]?.['id'] as string;
      assert.equal((await b.client.post(`/api/dashboard/focus/${id}`, { done: true })).status, 404);
      assert.equal(sessionsIn((await a.client.get('/api/planner/current')).body)[0]?.['done'], false);
    });

    it('counts the larger of quiz time and planned time, not both', async () => {
      const s = await signedIn(w, 'student');
      const plan = (await s.client.post('/api/planner/generate?tz=UTC', body)).body;
      await s.client.post(`/api/planner/sessions/${sessionsIn(plan)[0]?.['id'] as string}`, { done: true });
      await w.db.query(
        `INSERT INTO quiz_attempts (user_id, topic_id, status, started_at, finished_at, correct, total, percent, confidence_before, confidence_after, subject_before, subject_after)
         VALUES ($1, 'chain-rule', 'done', $2, $3, 4, 5, 80, 60, 62, 70, 72)`,
        [s.id, new Date(WED - 20 * 60_000), new Date(WED - 10 * 60_000)],
      );
      const overview = (await s.client.get('/api/dashboard/overview?tz=UTC')).body;
      assert.equal((overview['studyToday'] as Json)['minutes'], 60, 'a 10-minute quiz inside a 60-minute session is still 60');
    });
  });
});
