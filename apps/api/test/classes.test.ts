import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { analyseClass, type MemberInput } from '../src/modules/classes/analysis.js';
import { normalizeCode } from '../src/modules/classes/service.js';
import { signedIn, startWorld, type Client, type TestWorld } from './helpers.js';

let w: TestWorld;
before(async () => {
  w = await startWorld();
});
after(async () => w.close());


async function createClass(teacher: Client, name = 'Year 12 Mathematics', subject = 'Mathematics'): Promise<{ id: string; code: string }> {
  const res = await teacher.post('/api/teacher/classes', { name, subject });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return { id: res.body['id'] as string, code: res.body['code'] as string };
}

/** Gives a student quiz history by writing the evaluator's output tables the same way a finished quiz does. */
async function giveScores(studentId: string, scores: Record<string, number>, lastActiveDaysAgo = 0, percents: number[] = [70] /* newest first */): Promise<void> {
  for (const [subject, score] of Object.entries(scores)) {
    await w.db.query('INSERT INTO student_subjects (user_id, subject, score) VALUES ($1, $2, $3) ON CONFLICT (user_id, subject) DO UPDATE SET score = $3', [studentId, subject, score]);
  }
  let i = 0;
  for (const percent of percents) {
    await w.db.query(
      `INSERT INTO quiz_attempts (user_id, topic_id, status, started_at, finished_at, correct, total, percent) VALUES ($1, 'chain-rule', 'done', now() - make_interval(days => $2) - make_interval(hours => $3), now() - make_interval(days => $2) - make_interval(hours => $3), 3, 5, $4)`,
      [studentId, lastActiveDaysAgo, i * 2, percent],
    );
    i += 1;
  }
}

/** One finished quiz of five questions on a topic, with this many right. */
async function takeQuiz(studentId: string, topicId: string, correct: number): Promise<void> {
  const attempt = await w.db.first<{ id: string }>(
    `INSERT INTO quiz_attempts (user_id, topic_id, status, finished_at, correct, total, percent) VALUES ($1, $2, 'done', now(), $3, 5, $4) RETURNING id`,
    [studentId, topicId, correct, correct * 20],
  );
  await w.db.query(
    `INSERT INTO quiz_answers (attempt_id, position, question_id, difficulty, correct, ms, chosen)
     SELECT $1, n, id, difficulty, n <= $3, 9000, 0 FROM (SELECT id, difficulty, row_number() OVER (ORDER BY id) AS n FROM questions WHERE topic_id = $2) q WHERE n <= 5`,
    [attempt?.id, topicId, correct],
  );
}

describe('teacher side', () => {
  it('creates a class with a well-formed code and lists it', async () => {
    const t = await signedIn(w, 'teacher', 'Teacher Okafor');
    const made = await createClass(t.client, '  Year 12 Mathematics ', ' Mathematics ');
    assert.match(made.code, /^[A-HJKMNP-Z2-9]{4}-[A-HJKMNP-Z2-9]{4}$/);
    const list = await t.client.get('/api/teacher/classes');
    assert.deepEqual(list.body['classes'], [{ id: made.id, name: 'Year 12 Mathematics', subject: 'Mathematics', studentCount: 0 }]);
  });

  it('validates names and subjects', async () => {
    const t = await signedIn(w, 'teacher');
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'x', subject: 'Physics' })).status, 422);
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'Physics', subject: '' })).status, 422);
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'n'.repeat(61), subject: 'Physics' })).status, 422);
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'Bad\u0000name', subject: 'Physics' })).status, 422);
    assert.equal((await t.client.post('/api/teacher/classes', { subject: 'Physics' })).status, 422);
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'Potions', subject: 'Potions' })).status, 422, 'only subjects that quizzes are filed under');
    assert.equal((await t.client.post('/api/teacher/classes', { name: 'My form', subject: 'All subjects' })).status, 200);
  });

  it('renames a class, removes a student and deletes a class, for its own teacher only', async () => {
    const t = await signedIn(w, 'teacher');
    const other = await signedIn(w, 'teacher');
    const s = await signedIn(w, 'student');
    const cls = await createClass(t.client);
    await s.client.post('/api/classes/join', { code: cls.code });
    const url = `/api/teacher/classes/${cls.id}`;
    for (const c of [other.client, s.client]) {
      const refused = c === s.client ? 403 : 404;
      assert.equal((await c.req('PUT', url, { name: 'Taken over' })).status, refused);
      assert.equal((await c.del(`${url}/students/${s.id}`)).status, refused);
      assert.equal((await c.del(url)).status, refused);
    }
    assert.equal((await t.client.req('PUT', url, { name: 'x' })).status, 422);
    assert.equal((await t.client.req('PUT', url, { name: ' SS 2 Gold ' })).status, 200);
    assert.equal((await t.client.get(url)).body['name'], 'SS 2 Gold');

    assert.equal((await t.client.del(`${url}/students/not-a-uuid`)).status, 404);
    assert.equal((await t.client.del(`${url}/students/${s.id}`)).status, 200);
    assert.equal((await t.client.del(`${url}/students/${s.id}`)).status, 404);
    assert.deepEqual((await s.client.get('/api/classes')).body['classes'], []);

    await s.client.post('/api/classes/join', { code: cls.code });
    assert.equal((await t.client.del(url)).status, 200);
    assert.equal((await t.client.get(url)).status, 404);
    assert.deepEqual((await s.client.get('/api/classes')).body['classes'], []);
  });

  it('keeps markup as plain text (it is only ever shown with textContent)', async () => {
    const t = await signedIn(w, 'teacher');
    const made = await t.client.post('/api/teacher/classes', { name: '<img src=x onerror=alert(1)>', subject: 'Mathematics' });
    assert.equal(made.status, 200);
    assert.equal(made.body['name'], '<img src=x onerror=alert(1)>');
  });

  it('is teachers only: students and signed-out visitors are refused', async () => {
    const s = await signedIn(w, 'student');
    assert.equal((await s.client.get('/api/teacher/classes')).status, 403);
    assert.equal((await s.client.post('/api/teacher/classes', { name: 'Mine', subject: 'Maths' })).status, 403);
    const admin = await signedIn(w, 'admin');
    assert.equal((await admin.client.get('/api/teacher/classes')).status, 403);
    s.client.cookies.clear();
    assert.equal((await s.client.get('/api/teacher/classes')).status, 401);
  });

  it('shows nobody else\'s class: other teachers get a plain 404', async () => {
    const a = await signedIn(w, 'teacher');
    const b = await signedIn(w, 'teacher');
    const cls = await createClass(a.client);
    assert.equal((await b.client.get(`/api/teacher/classes/${cls.id}`)).status, 404);
    assert.equal((await b.client.post(`/api/teacher/classes/${cls.id}/code`)).status, 404);
    assert.equal((await b.client.get('/api/teacher/classes/not-a-uuid')).status, 404);
    assert.equal((await b.client.get('/api/teacher/classes/00000000-0000-4000-8000-000000000000')).status, 404);
    assert.deepEqual((await b.client.get('/api/teacher/classes')).body['classes'], []);
  });

  it('replaces a leaked code: the old one stops working, members stay', async () => {
    const t = await signedIn(w, 'teacher');
    const s = await signedIn(w, 'student');
    const cls = await createClass(t.client);
    assert.equal((await s.client.post('/api/classes/join', { code: cls.code })).status, 200);
    const fresh = await t.client.post(`/api/teacher/classes/${cls.id}/code`);
    assert.equal(fresh.status, 200);
    assert.notEqual(fresh.body['code'], cls.code);
    const late = await signedIn(w, 'student');
    assert.equal((await late.client.post('/api/classes/preview', { code: cls.code })).status, 404);
    assert.equal((await late.client.post('/api/classes/preview', { code: fresh.body['code'] })).status, 200);
    const detail = await t.client.get(`/api/teacher/classes/${cls.id}`);
    assert.equal((detail.body['students'] as unknown[]).length, 1);
  });
});

describe('student side', () => {
  it('previews, joins, lists and leaves', async () => {
    const t = await signedIn(w, 'teacher', 'Teacher Okafor');
    const s = await signedIn(w, 'student', 'Amara Okoye');
    const cls = await createClass(t.client);

    const preview = await s.client.post('/api/classes/preview', { code: cls.code.toLowerCase().replace('-', ' ') });
    assert.equal(preview.status, 200);
    assert.deepEqual(preview.body, { name: 'Year 12 Mathematics', subject: 'Mathematics', teacherName: 'Teacher Okafor', studentCount: 0 });
    assert.deepEqual((await s.client.get('/api/classes')).body['classes'], [], 'previewing does not join');

    const joined = await s.client.post('/api/classes/join', { code: cls.code });
    assert.equal(joined.status, 200);
    assert.equal(joined.body['id'], cls.id);
    assert.equal(joined.body['teacherName'], 'Teacher Okafor');
    const mine = (await s.client.get('/api/classes')).body['classes'] as { id: string }[];
    assert.equal(mine.length, 1);

    assert.equal((await s.client.post('/api/classes/join', { code: cls.code })).status, 409);
    const seen = await t.client.get(`/api/teacher/classes/${cls.id}`);
    assert.deepEqual((seen.body['students'] as { name: string }[]).map((x) => x.name), ['Amara Okoye']);

    assert.equal((await s.client.del(`/api/classes/${cls.id}`)).status, 200);
    assert.equal((await s.client.del(`/api/classes/${cls.id}`)).status, 404);
    assert.deepEqual((await s.client.get('/api/classes')).body['classes'], []);
    assert.equal(((await t.client.get(`/api/teacher/classes/${cls.id}`)).body['students'] as unknown[]).length, 0);
  });

  it('answers every bad code the same way: not found', async () => {
    const s = await signedIn(w, 'student');
    const shapes = ['ZZZZ-ZZZZ', '1234', 'not a code', 'AAAA-AAA0', '', '<script>'];
    const bodies: unknown[] = [];
    for (const code of shapes.slice(0, 4)) {
      const r = await s.client.post('/api/classes/preview', { code });
      assert.equal(r.status, 404, code);
      bodies.push(r.body);
    }
    assert.ok(bodies.every((b) => JSON.stringify(b) === JSON.stringify(bodies[0])));
    assert.equal((await s.client.post('/api/classes/preview', { code: '' })).status, 422);
  });

  it('rate-limits wrong guesses per account (5 a minute)', async () => {
    const s = await signedIn(w, 'student');
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) statuses.push((await s.client.post('/api/classes/preview', { code: `QQQQ-QQQ${i + 2}` })).status);
    assert.deepEqual(statuses, [404, 404, 404, 404, 404, 429, 429]);
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    const blocked = await s.client.post('/api/classes/join', { code: cls.code });
    assert.equal(blocked.status, 429, 'even the right code waits while the guess limit is hit');
    assert.ok(Number(blocked.headers['retry-after']) > 0);
  });

  it('rate-limits wrong guesses per address, across accounts', async () => {
    const ip = '10.77.0.1';
    let last = 0;
    for (let i = 0; i < 22; i++) {
      const s = await signedIn(w, 'student', undefined, ip);
      last = (await s.client.post('/api/classes/preview', { code: `QQQQ-QQ${i % 8 + 2}${i % 7 + 2}` })).status;
    }
    assert.equal(last, 429);
  });

  it('is students only', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    assert.equal((await t.client.post('/api/classes/join', { code: cls.code })).status, 403);
    assert.equal((await t.client.get('/api/classes')).status, 403);
    assert.equal((await t.client.del(`/api/classes/${cls.id}`)).status, 403);
  });

  it('refuses to join when a class is full', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    await w.db.query(
      `INSERT INTO class_members (class_id, student_id) SELECT $1, gen_random_uuid() FROM generate_series(1, 500)`,
      [cls.id],
    );
    const s = await signedIn(w, 'student');
    const res = await s.client.post('/api/classes/join', { code: cls.code });
    assert.equal(res.status, 409);
    assert.equal(((await s.client.get('/api/classes')).body['classes'] as unknown[]).length, 0, 'nothing was left half-done');
  });
});

describe('what the teacher sees', () => {
  it('withholds class numbers until 3 students have joined', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    const a = await signedIn(w, 'student');
    const b = await signedIn(w, 'student');
    await giveScores(a.id, { Calculus: 90 });
    await giveScores(b.id, { Calculus: 30 });
    await a.client.post('/api/classes/join', { code: cls.code });
    await b.client.post('/api/classes/join', { code: cls.code });
    const d = (await t.client.get(`/api/teacher/classes/${cls.id}`)).body as { summary: Record<string, unknown>; topics: unknown[]; students: { average: number | null }[] };
    assert.equal(d.summary['studentCount'], 2);
    assert.equal(d.summary['minForStats'], 3);
    assert.equal(d.summary['classAverage'], null);
    assert.equal(d.summary['weakTopic'], null);
    assert.equal(d.summary['strongTopic'], null);
    assert.deepEqual(d.topics, []);
    assert.equal(d.students.length, 2, 'the roster itself is still shown');
  });

  it('shows the class average and its weakest and strongest topics from real quiz results', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    // [Mathematics average, right answers on matrices, right answers on integration]
    const plan = [[90, 5, 2], [55, 4, 1], [62, 5, 3], [65, 4, 2]] as const;
    for (const [average, matrices, integration] of plan) {
      const s = await signedIn(w, 'student');
      await giveScores(s.id, { Mathematics: average }, 0, []);
      await takeQuiz(s.id, 'matrices', matrices);
      await takeQuiz(s.id, 'integration', integration);
      assert.equal((await s.client.post('/api/classes/join', { code: cls.code })).status, 200);
    }
    const d = (await t.client.get(`/api/teacher/classes/${cls.id}`)).body as {
      code: string;
      summary: { classAverage: number; weakTopic: { name: string; average: number; belowCount: number }; strongTopic: { name: string; average: number } };
      topics: { name: string; average: number; belowCount: number; attempted: number }[];
    };
    assert.equal(d.code, cls.code);
    assert.equal(d.summary.classAverage, 68, 'mean of each student\'s own average');
    assert.equal(d.summary.weakTopic.name, 'Integration');
    assert.equal(d.summary.weakTopic.average, 40);
    assert.equal(d.summary.weakTopic.belowCount, 3);
    assert.equal(d.summary.strongTopic.name, 'Matrices');
    assert.equal(d.summary.strongTopic.average, 90);
    assert.deepEqual(d.topics.map((x) => x.name), ['Integration', 'Matrices'], 'weakest first');
    assert.ok(d.topics.every((x) => x.attempted === 4));
  });

  it('shows a subject teacher only that subject, and a form teacher all of them', async () => {
    const t = await signedIn(w, 'teacher');
    const chemistry = await createClass(t.client, 'SS 2 Chemistry', 'Chemistry');
    const form = await createClass(t.client, 'SS 2 Gold', 'All subjects');
    for (let i = 0; i < 3; i++) {
      const s = await signedIn(w, 'student');
      await giveScores(s.id, { Mathematics: 20, Chemistry: 80 }, 0, []);
      await takeQuiz(s.id, 'matrices', 1);
      await takeQuiz(s.id, 'chemistry.ss2.gas-laws', 4);
      for (const c of [chemistry, form]) assert.equal((await s.client.post('/api/classes/join', { code: c.code })).status, 200);
    }
    const onlyMaths = await signedIn(w, 'student', 'Only Maths');
    await giveScores(onlyMaths.id, { Mathematics: 30 }, 0, []);
    await takeQuiz(onlyMaths.id, 'matrices', 2);
    await onlyMaths.client.post('/api/classes/join', { code: chemistry.code });

    const body = (await t.client.get(`/api/teacher/classes/${chemistry.id}`)).body as { summary: { classAverage: number }; students: Array<Record<string, unknown>> };
    assert.equal(body.summary.classAverage, 80);
    assert.ok(!JSON.stringify(body).includes('Matrices'));
    const row = body.students.find((r) => r['name'] === 'Only Maths');
    assert.deepEqual([row?.['average'], row?.['lastActiveDays'], row?.['status'], row?.['weakestTopic']], [null, null, 'new', null]);

    const all = (await t.client.get(`/api/teacher/classes/${form.id}`)).body as { summary: { classAverage: number; weakTopic: { name: string } } };
    assert.deepEqual([all.summary.classAverage, all.summary.weakTopic.name], [50, 'Matrices']);
  });

  it('flags students who need attention or have gone quiet, with the reason', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    const names = { strong: 'Strong Sam', weak: 'Weak Wale', quiet: 'Quiet Qudus', fresh: 'Fresh Fola' };
    const strong = await signedIn(w, 'student', names.strong);
    const weak = await signedIn(w, 'student', names.weak);
    const quiet = await signedIn(w, 'student', names.quiet);
    const fresh = await signedIn(w, 'student', names.fresh);
    await giveScores(strong.id, { Mathematics: 88 }, 0, [94, 92, 90, 70, 60]);
    await giveScores(weak.id, { Mathematics: 50 }, 1);
    await takeQuiz(weak.id, 'matrices', 1);
    await takeQuiz(weak.id, 'integration', 4);
    await giveScores(quiet.id, { Mathematics: 80 }, 9);
    for (const s of [strong, weak, quiet, fresh]) await s.client.post('/api/classes/join', { code: cls.code });
    await w.db.query(`UPDATE class_members SET joined_at = now() - interval '10 days' WHERE student_id = $1`, [fresh.id]);
    const rows = ((await t.client.get(`/api/teacher/classes/${cls.id}`)).body['students'] as Array<Record<string, unknown>>);
    const by = (n: string) => rows.find((r) => r['name'] === n) as Record<string, unknown>;
    assert.equal(by(names.strong)['status'], 'on_track');
    assert.equal(by(names.strong)['trend'], 'up');
    assert.equal(by(names.weak)['status'], 'attention');
    assert.equal(by(names.weak)['reason'], 'Average below 55%');
    assert.equal(by(names.weak)['weakestTopic'], 'Matrices');
    assert.equal(by(names.quiet)['status'], 'inactive');
    assert.equal(by(names.quiet)['reason'], 'No quiz for 9 days');
    assert.equal(by(names.fresh)['status'], 'inactive');
    assert.equal(by(names.fresh)['reason'], 'Has not taken a quiz yet');
    assert.equal(by(names.fresh)['average'], null);
    assert.deepEqual(Object.keys(by(names.weak)).sort(), ['average', 'id', 'lastActiveDays', 'name', 'reason', 'status', 'trend', 'weakestTopic']);
  });

  it('never exposes e-mails, chats or anything beyond the agreed fields', async () => {
    const t = await signedIn(w, 'teacher');
    const cls = await createClass(t.client);
    const s = await signedIn(w, 'student', 'Private Person');
    await s.client.post('/api/classes/join', { code: cls.code });
    const text = JSON.stringify((await t.client.get(`/api/teacher/classes/${cls.id}`)).body);
    assert.ok(!text.includes(s.email));
    assert.ok(!text.includes('password'));
    assert.ok(!text.includes('@school.test'));
  });
});

describe('analysis (pure)', () => {
  const now = new Date('2026-11-06T12:00:00Z');
  const member = (id: string, marks: Record<string, number>, daysAgo: number | null): MemberInput => ({
    id,
    name: id,
    joinedAt: new Date('2026-11-01T00:00:00Z'),
    topics: Object.entries(marks).map(([name, percent]) => ({ id: name, name, correct: percent / 10, total: 10 })),
    performance: {
      average: Object.keys(marks).length ? 70 : null,
      subjects: {},
      trend: 'flat',
      lastActiveAt: daysAgo === null ? null : new Date(now.getTime() - daysAgo * 86_400_000),
    },
  });

  it('ranks topics weakest first and breaks ties by name', () => {
    const a = analyseClass([member('a', { Zed: 70, Alpha: 70, Low: 40 }, 0), member('b', { Zed: 70, Alpha: 70, Low: 40 }, 0), member('c', { Zed: 70, Alpha: 70, Low: 40 }, 0)], now);
    assert.deepEqual(a.topics.map((t) => t.name), ['Low', 'Alpha', 'Zed']);
    assert.equal(a.summary.weakTopic?.name, 'Low');
    assert.equal(a.summary.strongTopic?.name, 'Zed');
  });

  it('does not let one student, or the only topic, speak for the class', () => {
    const a = analyseClass([member('a', { Common: 70, Rare: 10 }, 0), member('b', { Common: 70 }, 0), member('c', { Common: 70 }, 0)], now);
    assert.deepEqual(a.topics.map((t) => [t.name, t.attempted]), [['Rare', 1], ['Common', 3]]);
    assert.deepEqual([a.summary.weakTopic, a.summary.strongTopic], [null, null]);
  });

  it('names no weak topic for a student who got everything right', () => {
    assert.equal(analyseClass([member('a', { Sets: 100 }, 0)], now).students[0]?.weakestTopic, null);
  });

  it('handles a class of students who have not studied yet', () => {
    const a = analyseClass([member('a', {}, null), member('b', {}, null), member('c', {}, null)], now);
    assert.equal(a.summary.classAverage, null);
    assert.equal(a.summary.weakTopic, null);
    assert.deepEqual(a.topics, []);
  });

  it('normalises codes', () => {
    assert.equal(normalizeCode('k7mq-4xpt'), 'K7MQ4XPT');
    assert.equal(normalizeCode(' K7MQ 4XPT '), 'K7MQ4XPT');
    assert.equal(normalizeCode('K7MQ-4XP0'), null, 'no zeros');
    assert.equal(normalizeCode('SHORT'), null);
  });
});
