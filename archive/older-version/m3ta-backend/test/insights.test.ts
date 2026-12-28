import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { buildAnalytics, buildDashboard, gpaFrom, type Clock } from '../src/modules/insights/engine.js';
import { addDays, endOfMonth, localDay, mondayOf, monthBack, validTimeZone } from '../src/platform/calendar.js';
import type { HistoryAttempt, QuizHistory } from '../src/modules/quizzes/index.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

const TOPICS = [
  { id: 'chain-rule', name: 'Chain Rule', subject: 'Calculus' },
  { id: 'integration', name: 'Integration', subject: 'Calculus' },
  { id: 'matrices', name: 'Matrices', subject: 'Algebra' },
];
const NOW = new Date('2026-11-08T12:00:00Z'); // a Sunday
const UTC: Clock = { now: NOW, timeZone: 'UTC' };

/** A finished quiz `daysAgo` days before NOW (at 10:00 UTC), taking `minutes`. */
function quiz(daysAgo: number, topicId: string, o: { minutes?: number; percent?: number; conf?: [number, number]; subj?: [number, number] } = {}): HistoryAttempt {
  const topic = TOPICS.find((t) => t.id === topicId);
  const finished = new Date(NOW.getTime() - daysAgo * 86_400_000 - 2 * 3_600_000);
  return {
    topicId,
    subject: topic?.subject ?? 'Calculus',
    startedAt: new Date(finished.getTime() - (o.minutes ?? 5) * 60_000),
    finishedAt: finished,
    percent: o.percent ?? 70,
    confidenceBefore: o.conf?.[0] ?? 60,
    confidenceAfter: o.conf?.[1] ?? 60,
    subjectBefore: o.subj?.[0] ?? 70,
    subjectAfter: o.subj?.[1] ?? 70,
  };
}

const history = (attempts: HistoryAttempt[], extra: Partial<QuizHistory> = {}): QuizHistory => ({
  topics: TOPICS,
  attempts,
  confidence: attempts[attempts.length - 1]?.confidenceAfter ?? null,
  subjectScores: {},
  answers: {},
  ...extra,
});

describe('insights: calendar days', () => {
  it('puts an instant on the right day for each time zone', () => {
    const late = new Date('2026-11-08T23:30:00Z');
    assert.equal(localDay(late, 'UTC'), '2026-11-08');
    assert.equal(localDay(late, 'Africa/Lagos'), '2026-11-09');
    assert.equal(localDay(late, 'America/Los_Angeles'), '2026-11-08');
    assert.equal(localDay(new Date('2026-11-08T03:00:00Z'), 'America/Los_Angeles'), '2026-11-07');
  });

  it('does day arithmetic on dates, not hours', () => {
    assert.equal(addDays('2026-11-08', 1), '2026-11-09');
    assert.equal(addDays('2026-03-01', -1), '2026-02-28');
    assert.equal(addDays('2024-03-01', -1), '2024-02-29');
    assert.equal(mondayOf('2026-11-08'), '2026-11-02', 'a Sunday belongs to the week that began on Monday');
    assert.equal(mondayOf('2026-11-02'), '2026-11-02');
    assert.equal(endOfMonth('2026-02-10'), '2026-02-28');
    assert.equal(endOfMonth('2028-02-10'), '2028-02-29');
    assert.equal(monthBack('2026-01-15', 2), '2025-11');
    assert.equal(monthBack('2026-11-30', 0), '2026-11');
  });

  it('only accepts real time zone names', () => {
    assert.equal(validTimeZone('Africa/Lagos'), 'Africa/Lagos');
    assert.equal(validTimeZone('UTC'), 'UTC');
    assert.equal(validTimeZone('Mars/Olympus'), null);
    assert.equal(validTimeZone("'; DROP TABLE users;--"), null);
    assert.equal(validTimeZone(''), null);
  });
});

describe('insights: dashboard numbers', () => {
  // Quizzes on days 6, 5, then 3, 2, 1 and today (a gap on day 4). Confidence climbs 60 to 75.
  const attempts = [
    quiz(6, 'chain-rule', { minutes: 6, conf: [60, 64], subj: [70, 68] }),
    quiz(5, 'integration', { minutes: 5, conf: [64, 66], subj: [68, 69] }),
    quiz(3, 'chain-rule', { minutes: 8, conf: [66, 70], subj: [69, 72] }),
    quiz(2, 'matrices', { minutes: 4, conf: [70, 72], subj: [70, 74] }),
    quiz(1, 'chain-rule', { minutes: 5, conf: [72, 73], subj: [72, 74] }),
    quiz(0, 'integration', { minutes: 7, conf: [73, 75], subj: [74, 77] }),
  ];
  const dash = buildDashboard(history(attempts, { subjectScores: { Calculus: 77, Algebra: 74 } }), new Map(), 'Amara', UTC);

  it('counts a streak of consecutive days and compares it with a week ago', () => {
    assert.equal(dash.streak.days, 4, 'today, yesterday, 2 and 3 days ago');
    assert.equal(dash.streak.deltaWeek, 4, 'a week ago there was no run');
  });

  it('keeps a streak alive until the day is over', () => {
    const noQuizToday = buildDashboard(history(attempts.slice(0, 5)), new Map(), 'A', UTC);
    assert.equal(noQuizToday.streak.days, 3, 'yesterday, 2 and 3 days ago still count');
    assert.equal(buildDashboard(history([quiz(3, 'matrices')]), new Map(), 'A', UTC).streak.days, 0, 'two empty days break it');
  });

  it('adds up study minutes per day and compares with yesterday', () => {
    assert.equal(dash.studyToday.minutes, 7);
    assert.equal(dash.studyToday.deltaMinutes, 2, '7 today, 5 yesterday');
    assert.deepEqual(dash.weekly.map((d) => d.minutes), [6, 5, 0, 8, 4, 5, 7]);
    assert.equal(dash.weekly[6]?.date, '2026-11-08');
    assert.equal(dash.weekly[0]?.date, '2026-11-02');
  });

  it('rebuilds confidence and the GPA estimate as they were', () => {
    assert.equal(dash.confidence.percent, 75);
    assert.equal(dash.confidence.delta, 15, 'a week ago, before the first quiz, it was 60');
    assert.equal(dash.confidence.deltaLabel, 'since last week');
    assert.equal(dash.predictedGpa.value, gpaFrom(Math.round((77 + 74) / 2), 75));
    assert.equal(dash.predictedGpa.scale, 5);
    assert.equal(dash.predictedGpa.delta, Math.round((gpaFrom(76, 75) - gpaFrom(70, 60)) * 100) / 100);
    assert.deepEqual(dash.subjects, [{ name: 'Algebra', score: 74 }, { name: 'Calculus', score: 77 }]);
  });

  it('keeps the estimate between 0 and 5', () => {
    assert.equal(gpaFrom(100, 98), 5);
    assert.ok(gpaFrom(0, 5) >= 0 && gpaFrom(0, 5) < 5);
  });

  it('a student with no quizzes sees the starting point, not an error', () => {
    const fresh = buildDashboard(history([]), new Map(), 'New Student', UTC);
    assert.deepEqual(fresh.subjects, [{ name: 'Algebra', score: 70 }, { name: 'Calculus', score: 70 }]);
    assert.deepEqual([fresh.streak.days, fresh.studyToday.minutes, fresh.confidence.percent, fresh.confidence.delta, fresh.predictedGpa.delta], [0, 0, 60, 0, 0]);
    assert.equal(fresh.weekly.length, 7);
  });

  it('counts a late-evening quiz on the student\'s own day', () => {
    // 23:30 UTC on the 7th is 00:30 on the 8th in Lagos, so "today" there, but "yesterday" in UTC.
    const finished = new Date('2026-11-07T23:30:00Z');
    const a: HistoryAttempt = { ...quiz(0, 'matrices'), startedAt: new Date(finished.getTime() - 4 * 60_000), finishedAt: finished };
    assert.equal(buildDashboard(history([a]), new Map(), 'A', UTC).studyToday.minutes, 0);
    assert.equal(buildDashboard(history([a]), new Map(), 'A', { now: NOW, timeZone: 'Africa/Lagos' }).studyToday.minutes, 4);
  });
});

describe('insights: today\'s focus', () => {
  it('starts with the weakest subject, longer for weaker ones', () => {
    const d = buildDashboard(history([], { subjectScores: { Calculus: 55, Algebra: 90 } }), new Map(), 'A', UTC);
    // With no quizzes yet, both subjects are at the starting 70, so the order falls back to topic names.
    assert.equal(d.focus.length, 3);
    const weak = buildDashboard(history([quiz(1, 'chain-rule', { subj: [70, 50] }), quiz(0, 'matrices', { subj: [70, 90] })]), new Map(), 'A', UTC);
    assert.deepEqual(weak.focus.map((f) => f.id), ['integration', 'chain-rule', 'matrices'], 'Calculus (50 yesterday) first; the untried topic before the tried one');
    assert.deepEqual(weak.focus.map((f) => f.minutes), [45, 45, 30]);
  });

  it('does not reshuffle after the student finishes a quiz today', () => {
    const before = buildDashboard(history([quiz(1, 'chain-rule', { subj: [70, 50] })]), new Map(), 'A', UTC);
    const after = buildDashboard(history([quiz(1, 'chain-rule', { subj: [70, 50] }), quiz(0, 'integration', { subj: [50, 95], percent: 100 })]), new Map(), 'A', UTC);
    assert.deepEqual(after.focus.map((f) => f.id), before.focus.map((f) => f.id));
    assert.equal(after.focus.find((f) => f.id === 'integration')?.done, true);
  });

  it('is done when a quiz on that topic was taken today, and the latest of a quiz or a tick wins', () => {
    const attempts = [quiz(0, 'chain-rule')]; // finished at 10:00 UTC today
    const auto = buildDashboard(history(attempts), new Map(), 'A', UTC);
    assert.equal(auto.focus.find((f) => f.id === 'chain-rule')?.done, true);
    assert.equal(auto.focus.find((f) => f.id === 'integration')?.done, false);
    const at = (iso: string): Date => new Date(iso);
    const laterTick = buildDashboard(history(attempts), new Map([['chain-rule', { done: false, at: at('2026-11-08T11:00:00Z') }], ['integration', { done: true, at: at('2026-11-08T11:00:00Z') }]]), 'A', UTC);
    assert.equal(laterTick.focus.find((f) => f.id === 'chain-rule')?.done, false, 'un-ticked after the quiz');
    assert.equal(laterTick.focus.find((f) => f.id === 'integration')?.done, true);
    const earlierTick = buildDashboard(history(attempts), new Map([['chain-rule', { done: false, at: at('2026-11-08T08:00:00Z') }]]), 'A', UTC);
    assert.equal(earlierTick.focus.find((f) => f.id === 'chain-rule')?.done, true, 'a quiz finished after an un-tick ticks it again');
  });
});

describe('insights: analytics numbers', () => {
  const attempts = [
    quiz(40, 'chain-rule', { percent: 50, conf: [60, 62], subj: [70, 66] }),
    quiz(20, 'chain-rule', { percent: 60, conf: [62, 66], subj: [66, 68] }),
    quiz(9, 'integration', { percent: 40, conf: [66, 64], subj: [68, 64] }),
    quiz(2, 'chain-rule', { percent: 90, conf: [64, 72], subj: [64, 70] }),
    quiz(1, 'matrices', { percent: 80, conf: [72, 75], subj: [70, 76] }),
  ];
  const answers = { 'chain-rule': { correct: 9, total: 15 }, integration: { correct: 2, total: 5 }, matrices: { correct: 4, total: 5 } };
  const a = buildAnalytics(history(attempts, { answers, subjectScores: { Calculus: 70, Algebra: 76 } }), UTC);

  it('draws a year of whole weeks ending today', () => {
    assert.equal(a.heatmap.days.length, 52 * 7 + 7, 'from the Monday 52 weeks ago to Sunday today');
    assert.equal(a.heatmap.days[0]?.date, '2025-11-03');
    assert.equal(a.heatmap.days[a.heatmap.days.length - 1]?.date, '2026-11-08');
    assert.equal(a.heatmap.days.find((d) => d.date === '2026-11-07')?.minutes, 5);
    assert.equal(a.heatmap.days.find((d) => d.date === '2026-11-05')?.minutes, 0);
  });

  it('summarises eight weeks and six months, the last of each being the current one', () => {
    assert.equal(a.weeks.length, 8);
    assert.deepEqual(a.weeks.map((w) => w.current), [false, false, false, false, false, false, false, true]);
    assert.equal(a.weeks[7]?.weekStart, '2026-11-02');
    assert.equal(a.weeks[7]?.quizzes, 2);
    assert.equal(a.weeks[7]?.minutes, 10);
    assert.equal(a.weeks[7]?.avgScore, Math.round((70 + 76) / 2));
    assert.equal(a.months.length, 6);
    assert.equal(a.months[5]?.month, '2026-11');
    assert.equal(a.months[0]?.month, '2026-06');
    assert.equal(a.months[5]?.current, true);
    assert.equal(a.months[5]?.minutes, 10, 'only this month\'s two quizzes');
    assert.equal(a.months[4]?.minutes, 10, 'the 20-day-ago and 9-day-ago quizzes fall in October; 40 days ago is late September');
  });

  it('compares each subject with a month ago', () => {
    const calculus = a.subjects.find((s) => s.name === 'Calculus');
    assert.deepEqual([calculus?.score, calculus?.previous], [70, 66]);
    assert.equal(calculus?.minutes, 5 + 5 + 5, 'quizzes in the last 30 days: 20, 9 and 2 days ago');
    const algebra = a.subjects.find((s) => s.name === 'Algebra');
    assert.deepEqual([algebra?.score, algebra?.previous], [76, 70]);
  });

  it('ranks weak concepts by accuracy, with a trend from the latest quiz', () => {
    assert.deepEqual(a.weakConcepts.map((c) => [c.concept, c.accuracy, c.attempts]), [['Integration', 40, 5], ['Chain Rule', 60, 15], ['Matrices', 80, 5]]);
    assert.equal(a.weakConcepts[1]?.trend, 'up', 'the latest chain-rule quiz (90) beat the earlier ones (50, 60)');
    assert.equal(a.weakConcepts[0]?.trend, 'flat', 'a single quiz has no trend');
    assert.equal(a.weakConcepts[0]?.quizTopic, 'Integration');
  });

  it('tracks confidence weekly and ends on today\'s value', () => {
    assert.equal(a.growth.length, 12);
    assert.equal(a.growth[11]?.confidence, 75);
    assert.equal(a.growth[11]?.weekStart, '2026-11-02');
    assert.equal(a.growth[0]?.confidence, 60, 'before the first quiz');
    assert.equal(a.growth[6]?.confidence, 62, 'the week of the 40-day-ago quiz');
  });

  it('forecasts with a range that widens, and says how much it knows', () => {
    const p = a.prediction;
    assert.equal(p.series.length, 8 + 8);
    assert.equal(p.series.filter((s) => s.forecast).length, 8);
    assert.ok(p.series.every((s) => s.low <= s.gpa && s.gpa <= s.high && s.high <= 5 && s.low >= 0));
    const open = p.series.filter((s) => s.forecast && s.high < 5 && s.low > 0).map((s) => Math.round((s.high - s.low) * 100));
    assert.ok(open.length > 0 && open.every((r, i) => i === 0 || (open[i - 1] ?? 0) <= r), 'the range never narrows (until it meets the top of the scale)');
    assert.equal(p.current, gpaFrom(73, 75));
    assert.equal(p.horizonWeeks, 8);
    assert.ok(p.basis.length >= 3 && p.basis.every((b) => b.length < 400));
    assert.ok(!p.basis.some((b) => b.includes('very few quizzes')), 'three or more recent quizzes is enough');
  });

  it('is honest when there is almost nothing to go on', () => {
    const none = buildAnalytics(history([]), UTC);
    assert.equal(none.heatmap.days.every((d) => d.minutes === 0), true);
    assert.equal(none.weakConcepts.length, 0);
    assert.equal(none.growth.every((g) => g.confidence === 60), true);
    assert.equal(none.weeks.every((w) => w.avgScore === 70 && w.quizzes === 0), true);
    assert.ok(none.prediction.basis[0]?.includes('very few quizzes'));
    const spread = none.prediction.series.filter((s) => s.forecast).map((s) => s.high - s.low);
    const normal = a.prediction.series.filter((s) => s.forecast).map((s) => s.high - s.low);
    assert.ok((spread[0] ?? 0) > (normal[0] ?? 1), 'a wider range with less data');
  });
});

/* ======================================================================
   The endpoints
   ====================================================================== */

describe('insights: endpoints', () => {
  let w: TestWorld;
  before(async () => {
    w = await startWorld();
  });
  after(async () => w.close());

  type Json = Record<string, unknown>;

  async function play(client: Client, topicId: string, correct: boolean): Promise<void> {
    const start = await client.post('/api/quizzes', { topicId });
    assert.equal(start.status, 200);
    const quizId = start.body['quizId'] as string;
    let question = start.body['question'] as { id: string; options: { id: string; text: string }[] };
    for (let i = 0; i < 5; i++) {
      const row = await w.db.first<{ options: string[] }>('SELECT options FROM questions WHERE id = $1', [question.id]);
      const right = row?.options[0];
      const pick = question.options.find((o) => (o.text === right) === correct);
      assert.ok(pick);
      await w.db.query(`UPDATE quiz_attempts SET shown_at = now() - interval '6 seconds' WHERE id = $1`, [quizId]);
      const res = await client.post(`/api/quizzes/${quizId}/answer`, { questionId: question.id, optionId: pick.id, ms: 6000 });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      question = (res.body['next'] ?? question) as typeof question;
    }
  }

  it('is for signed-in students only', async () => {
    const t = await signedIn(w, 'teacher');
    const admin = await signedIn(w, 'admin');
    for (const url of ['/api/dashboard/overview', '/api/analytics']) {
      assert.equal((await new Client(w.app).get(url)).status, 401, url);
      assert.equal((await t.client.get(url)).status, 403, url);
      assert.equal((await admin.client.get(url)).status, 403, url);
    }
    assert.equal((await t.client.post('/api/dashboard/focus/chain-rule', { done: true })).status, 403);
  });

  it('answers a brand-new student with the starting point', async () => {
    const s = await signedIn(w, 'student', 'New Student');
    const res = await s.client.get('/api/dashboard/overview?tz=Africa/Lagos');
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.deepEqual(res.body['student'], { name: 'New Student' });
    assert.deepEqual(res.body['streak'], { days: 0, deltaWeek: 0 });
    assert.equal((res.body['confidence'] as Json)['percent'], 60);
    assert.equal((res.body['weekly'] as unknown[]).length, 7);
    assert.equal((res.body['focus'] as unknown[]).length, 3);
    assert.deepEqual((res.body['subjects'] as Json[]).map((x) => [x['name'], x['score']]), [['Algebra', 70], ['Calculus', 70]]);
    assert.equal((await s.client.get('/api/analytics')).status, 200);
  });

  it('takes the student\'s time zone, falls back for unknown ones, and rejects junk', async () => {
    const s = await signedIn(w, 'student');
    assert.equal((await s.client.get('/api/dashboard/overview?tz=America/Los_Angeles')).status, 200);
    assert.equal((await s.client.get('/api/dashboard/overview?tz=Mars/Olympus')).status, 200, 'unknown zone: UTC');
    assert.equal((await s.client.get(`/api/dashboard/overview?tz=${'x'.repeat(100)}`)).status, 422);
    assert.equal((await s.client.get('/api/analytics?tz=Europe/London&tz=UTC')).status, 422, 'repeated parameter');
  });

  it('reflects a real quiz on the dashboard and in analytics', async () => {
    const s = await signedIn(w, 'student', 'Quiz Taker');
    await play(s.client, 'chain-rule', true);
    const dash = (await s.client.get('/api/dashboard/overview')).body;
    assert.equal((dash['streak'] as Json)['days'], 1);
    assert.ok(((dash['studyToday'] as Json)['minutes'] as number) >= 1);
    const calculus = (dash['subjects'] as Json[]).find((x) => x['name'] === 'Calculus');
    assert.ok(((calculus?.['score'] as number) ?? 0) > 70, 'a perfect quiz lifts the subject');
    assert.ok(((dash['confidence'] as Json)['percent'] as number) > 60);
    assert.equal(((dash['focus'] as Json[]).find((f) => f['id'] === 'chain-rule') ?? { done: 'missing' })['done'], true);

    const analytics = (await s.client.get('/api/analytics')).body;
    const concepts = analytics['weakConcepts'] as Json[];
    assert.deepEqual(concepts.map((c) => [c['concept'], c['accuracy'], c['attempts']]), [['Chain Rule', 100, 5]]);
    assert.equal(((analytics['weeks'] as Json[])[7] as Json)['quizzes'], 1);
    assert.equal((analytics['heatmap'] as { days: Json[] }).days.at(-1)?.['minutes'], (dash['studyToday'] as Json)['minutes']);
  });

  it('lets a student tick a topic off and un-tick it, for their own day only', async () => {
    const s = await signedIn(w, 'student');
    const other = await signedIn(w, 'student');
    const focusOf = async (c: Client, id: string): Promise<unknown> => (((await c.get('/api/dashboard/overview')).body['focus'] as Json[]).find((f) => f['id'] === id) ?? {})['done'];
    const id = (((await s.client.get('/api/dashboard/overview')).body['focus'] as Json[])[0] as Json)['id'] as string;
    assert.equal(await focusOf(s.client, id), false);
    assert.equal((await s.client.post(`/api/dashboard/focus/${id}`, { done: true })).status, 204);
    assert.equal(await focusOf(s.client, id), true);
    assert.equal(await focusOf(other.client, id), false, 'another student is unaffected');
    assert.equal((await s.client.post(`/api/dashboard/focus/${id}`, { done: true })).status, 204, 'ticking twice is fine');
    assert.equal((await s.client.post(`/api/dashboard/focus/${id}`, { done: false })).status, 204);
    assert.equal(await focusOf(s.client, id), false);
    assert.equal((await s.client.post('/api/dashboard/focus/not-a-topic', { done: true })).status, 404);
    assert.equal((await s.client.post(`/api/dashboard/focus/${id}`, { done: 'yes' })).status, 422);
    assert.equal((await s.client.post(`/api/dashboard/focus/${id}`, {})).status, 422);
  });

  it('a quiz finished after an un-tick ticks the topic again', async () => {
    const s = await signedIn(w, 'student');
    const focus = async (): Promise<Json[]> => (await s.client.get('/api/dashboard/overview')).body['focus'] as Json[];
    const id = (await focus())[0]?.['id'] as string;
    await s.client.post(`/api/dashboard/focus/${id}`, { done: false });
    assert.equal((await focus())[0]?.['done'], false);
    await play(s.client, id, true);
    assert.equal((await focus())[0]?.['done'], true);
    assert.equal((await focus())[0]?.['id'], id, 'the list did not reshuffle');
  });

  it('slows down a script that hammers it', async () => {
    const s = await signedIn(w, 'student');
    let limited = 0;
    for (let i = 0; i < 65; i++) if ((await s.client.get('/api/analytics')).status === 429) limited += 1;
    assert.ok(limited >= 4 && limited <= 5, `got ${limited}`);
  });

  it('shows announcements banners data to the same student (the banner endpoint is separate and still works)', async () => {
    const s = await signedIn(w, 'student');
    assert.equal((await s.client.get('/api/announcements')).status, 200);
  });
});
