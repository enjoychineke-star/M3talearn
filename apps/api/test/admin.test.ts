import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import { monthEnds } from '../src/modules/admin/revenue.js';
import { Client, signedIn, startWorld, type TestWorld } from './helpers.js';

interface Person {
  client: Client;
  id: string;
  email: string;
}

interface Seed {
  admin: Person;
  greenfield: string;
  hillcrest: string;
  ada: Person;
  ben: Person;
  indie: Person;
  amara: Person;
  wale: Person;
  chidi: Person;
}

let w: TestWorld;

type Json = Record<string, unknown>;
const items = (body: Json): Json[] => body['items'] as Json[];
const names = (body: Json): string[] => items(body).map((i) => i['name'] as string);

async function score(studentId: string, subjectScore: number, daysAgo = 0): Promise<void> {
  await w.db.query('INSERT INTO student_subjects (user_id, subject, score) VALUES ($1, $2, $3) ON CONFLICT (user_id, subject) DO UPDATE SET score = $3', [studentId, 'Calculus', subjectScore]);
  await w.db.query(
    `INSERT INTO quiz_attempts (user_id, topic_id, status, started_at, finished_at, correct, total, percent) VALUES ($1, 'chain-rule', 'done', now() - make_interval(days => $2), now() - make_interval(days => $2), 3, 5, $3)`,
    [studentId, daysAgo, subjectScore],
  );
}

async function seed(): Promise<Seed> {
  const admin = await signedIn(w, 'admin', 'Root Admin');
  const greenfield = (await w.platform.admin.createSchool({ name: 'Greenfield College', city: 'Lagos', country: 'Nigeria', plan: 'school', status: 'active', seats: 200 })).id;
  const hillcrest = (await w.platform.admin.createSchool({ name: 'Hillcrest Academy', city: 'Abuja', country: 'Nigeria', plan: 'campus', status: 'trial', seats: 50 })).id;
  const ada = await signedIn(w, 'teacher', 'Ada Okafor');
  const ben = await signedIn(w, 'teacher', 'Ben Eze');
  const indie = await signedIn(w, 'teacher', 'Ivy Independent');
  const amara = await signedIn(w, 'student', 'Amara Nwosu');
  const wale = await signedIn(w, 'student', 'Wale Adeyemi');
  const chidi = await signedIn(w, 'student', 'Chidi Obi');
  await w.platform.admin.assignMember({ userId: ada.id, role: 'teacher', schoolId: greenfield });
  await w.platform.admin.assignMember({ userId: ben.id, role: 'teacher', schoolId: hillcrest });
  await w.platform.admin.assignMember({ userId: amara.id, role: 'student', schoolId: greenfield, grade: 'Grade 10' });
  await w.platform.admin.assignMember({ userId: wale.id, role: 'student', schoolId: greenfield, grade: 'Grade 11' });
  await score(amara.id, 80, 1);
  await score(wale.id, 60, 12);
  // Ada runs two classes; Amara and Wale are in the first, Amara also in the second.
  const first = await ada.client.post('/api/teacher/classes', { name: 'Year 12 Maths', subject: 'Mathematics' });
  const second = await ada.client.post('/api/teacher/classes', { name: 'Further Maths', subject: 'Mathematics' });
  for (const [student, made] of [[amara, first], [wale, first], [amara, second]] as const) {
    const joined = await student.client.post('/api/classes/join', { code: made.body['code'] });
    assert.equal(joined.status, 200, JSON.stringify(joined.body));
  }
  return { admin, greenfield, hillcrest, ada, ben, indie, amara, wale, chidi };
}

describe('admin: access and overview', () => {
  let s: Seed;
  before(async () => {
    w = await startWorld();
    s = await seed();
  });
  after(async () => w.close());

  const adminUrls = [
    '/api/admin/overview', '/api/admin/schools', '/api/admin/teachers', '/api/admin/students', '/api/admin/subscriptions',
    '/api/admin/school-options', '/api/admin/revenue', '/api/admin/reports/schools?range=all', '/api/admin/announcements', '/api/admin/audit',
  ];

  it('refuses everyone who is not a signed-in admin', async () => {
    const visitor = new Client(w.app);
    for (const url of adminUrls) {
      assert.equal((await visitor.get(url)).status, 401, `${url} signed out`);
      assert.equal((await s.amara.client.get(url)).status, 403, `${url} student`);
      assert.equal((await s.ada.client.get(url)).status, 403, `${url} teacher`);
      assert.equal((await s.admin.client.get(url)).status, 200, `${url} admin`);
    }
    assert.equal((await s.amara.client.post(`/api/admin/students/${s.wale.id}/status`, { status: 'suspended' })).status, 403);
    assert.equal((await s.ada.client.post('/api/admin/announcements', { title: 'Hello', body: 'Hello everyone here', audience: 'everyone', level: 'info' })).status, 403);
    const stillActive = await s.admin.client.get('/api/admin/students?status=suspended');
    assert.equal(stillActive.body['total'], 0);
  });

  it('blocks state changes that come from another origin', async () => {
    const foreign = new Client(w.app, '10.9.9.9', 'https://evil.example');
    foreign.cookies.set('m3ta_session', s.admin.client.cookies.get('m3ta_session') ?? '');
    const res = await foreign.post('/api/admin/announcements', { title: 'Hello', body: 'Hello everyone here', audience: 'everyone', level: 'info' });
    assert.equal(res.status, 403);
  });

  it('gives the head-counts the overview shows', async () => {
    await w.platform.admin.createSubscription({ subscriberType: 'school', subscriberId: s.greenfield, plan: 'school', seats: 200, amountCents: 80_000 });
    await w.platform.admin.createSubscription({ subscriberType: 'school', subscriberId: s.hillcrest, plan: 'campus', amountCents: 30_000, status: 'trialing' });
    const res = await s.admin.client.get('/api/admin/overview');
    assert.deepEqual(res.body, {
      currency: 'NGN',
      schools: { total: 2, active: 1 },
      teachers: { total: 3, active: 3 },
      students: { total: 3, activeThisWeek: 3 },
      mrrCents: 80_000,
    });
    await w.db.query(`DELETE FROM subscriptions`);
  });
});

describe('admin: lists', () => {
  let s: Seed;
  before(async () => {
    w = await startWorld();
    s = await seed();
  });
  after(async () => w.close());

  it('lists schools with their head-counts and average score', async () => {
    const res = await s.admin.client.get('/api/admin/schools');
    assert.equal(res.status, 200);
    assert.equal(res.body['total'], 2);
    assert.equal(res.body['pageSize'], 20);
    const rows = items(res.body);
    assert.deepEqual(rows.map((r) => r['name']), ['Greenfield College', 'Hillcrest Academy']);
    const green = rows[0] as Json;
    assert.equal(green['teachers'], 1);
    assert.equal(green['students'], 2);
    assert.equal(green['avgScore'], 70);
    assert.equal(green['plan'], 'school');
    assert.equal(green['status'], 'active');
    assert.equal(green['seats'], 200);
    assert.equal(rows[1]?.['avgScore'], null);
    assert.ok(!Number.isNaN(Date.parse(green['createdAt'] as string)));
  });

  it('searches, filters, sorts and pages schools on the server', async () => {
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?q=abuja')).body), ['Hillcrest Academy']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?q=GREEN')).body), ['Greenfield College']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?status=trial')).body), ['Hillcrest Academy']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?filter=campus')).body), ['Hillcrest Academy']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?sort=students&dir=desc')).body), ['Greenfield College', 'Hillcrest Academy']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?sort=plan&dir=desc')).body), ['Hillcrest Academy', 'Greenfield College']);
    // A search with SQL wildcards is matched literally.
    assert.equal((await s.admin.client.get('/api/admin/schools?q=%25')).body['total'], 0);
    for (let i = 0; i < 24; i++) await w.platform.admin.createSchool({ name: `Bulk School ${String(i).padStart(2, '0')}` });
    const p1 = await s.admin.client.get('/api/admin/schools?q=Bulk&page=1');
    const p2 = await s.admin.client.get('/api/admin/schools?q=Bulk&page=2');
    assert.equal(p1.body['total'], 24);
    assert.equal(items(p1.body).length, 20);
    assert.equal(items(p2.body).length, 4);
    const past = await s.admin.client.get('/api/admin/schools?q=Bulk&page=99');
    assert.equal(past.body['page'], 2);
    assert.equal(items(past.body).length, 4);
    await w.db.query(`DELETE FROM schools WHERE name LIKE 'Bulk School%'`);
  });

  it('rejects values it does not know', async () => {
    for (const url of ['/api/admin/schools?status=gone', '/api/admin/schools?filter=gold', '/api/admin/schools?sort=password', '/api/admin/teachers?status=trial', '/api/admin/students?sort=email', '/api/admin/subscriptions?status=paused', '/api/admin/schools?page=0', '/api/admin/schools?dir=sideways']) {
      assert.equal((await s.admin.client.get(url)).status, 422, url);
    }
  });

  it('lists teachers with school, classes and distinct students', async () => {
    const res = await s.admin.client.get('/api/admin/teachers');
    assert.equal(res.body['total'], 3);
    const byName = new Map(items(res.body).map((r) => [r['name'], r]));
    const ada = byName.get('Ada Okafor') as Json;
    assert.equal(ada['school'], 'Greenfield College');
    assert.equal(ada['schoolId'], s.greenfield);
    assert.equal(ada['classes'], 2);
    assert.equal(ada['students'], 2);
    assert.equal(ada['status'], 'active');
    assert.equal(ada['lastActiveDays'], 0);
    const indie = byName.get('Ivy Independent') as Json;
    assert.equal(indie['school'], 'Independent');
    assert.equal(indie['schoolId'], 'none');
    assert.equal(indie['classes'], 0);
    assert.ok(!('email' in ada), 'no e-mail addresses are returned');
  });

  it('filters teachers by school or "none", searches by school name, and sorts by data from other modules', async () => {
    assert.deepEqual(names((await s.admin.client.get(`/api/admin/teachers?filter=${s.greenfield}`)).body), ['Ada Okafor']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/teachers?filter=none')).body), ['Ivy Independent']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/teachers?q=hillcrest')).body), ['Ben Eze']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/teachers?q=ok')).body), ['Ada Okafor']);
    assert.equal(names((await s.admin.client.get('/api/admin/teachers?sort=classes&dir=desc')).body)[0], 'Ada Okafor');
    assert.deepEqual(names((await s.admin.client.get('/api/admin/teachers?sort=school&dir=asc')).body), ['Ada Okafor', 'Ben Eze', 'Ivy Independent']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/teachers?sort=name&dir=desc')).body), ['Ivy Independent', 'Ben Eze', 'Ada Okafor']);
    assert.equal((await s.admin.client.get('/api/admin/teachers?filter=not-an-id')).body['total'], 0);
  });

  it('lists students with school, grade, average and plan', async () => {
    const res = await s.admin.client.get('/api/admin/students?sort=average&dir=desc');
    assert.deepEqual(names(res.body), ['Amara Nwosu', 'Wale Adeyemi', 'Chidi Obi']);
    const [amara, wale, chidi] = items(res.body) as [Json, Json, Json];
    assert.deepEqual([amara['school'], amara['grade'], amara['average'], amara['plan'], amara['lastActiveDays']], ['Greenfield College', 'Grade 10', 80, 'school', 0]);
    assert.deepEqual([wale['average'], wale['grade']], [60, 'Grade 11']);
    assert.deepEqual([chidi['school'], chidi['average'], chidi['plan'], chidi['grade']], [null, null, 'free', 'Not set']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/students?filter=none')).body), ['Chidi Obi']);
    assert.deepEqual(names((await s.admin.client.get(`/api/admin/students?filter=${s.greenfield}&sort=name`)).body), ['Amara Nwosu', 'Wale Adeyemi']);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/students?q=greenfield')).body), ['Amara Nwosu', 'Wale Adeyemi']);
  });

  it('a student with their own subscription shows that plan', async () => {
    await w.platform.admin.createSubscription({ subscriberType: 'student', subscriberId: s.chidi.id, plan: 'pro', amountCents: 800 });
    const res = await s.admin.client.get('/api/admin/students?q=chidi');
    assert.equal((items(res.body)[0] as Json)['plan'], 'pro');
    await w.db.query('DELETE FROM subscriptions');
  });

  it('lists the schools for filters and announcement targets', async () => {
    const res = await s.admin.client.get('/api/admin/school-options');
    assert.deepEqual(res.body['schools'], [{ id: s.greenfield, name: 'Greenfield College' }, { id: s.hillcrest, name: 'Hillcrest Academy' }]);
  });
});

describe('admin: changing accounts and the audit trail', () => {
  let s: Seed;
  before(async () => {
    w = await startWorld();
    s = await seed();
  });
  after(async () => w.close());

  it('suspending a student ends their session at once and blocks sign-in; re-activating restores it', async () => {
    assert.equal((await s.wale.client.get('/api/me')).status, 200);
    const res = await s.admin.client.post(`/api/admin/students/${s.wale.id}/status`, { status: 'suspended' });
    assert.deepEqual(res.body, { id: s.wale.id, status: 'suspended' });
    assert.equal((await s.wale.client.get('/api/me')).status, 401);
    const again = await new Client(w.app).post('/api/auth/login', { email: s.wale.email, password: 'Correct-Horse-9', remember: false });
    assert.notEqual(again.status, 200);
    assert.deepEqual(names((await s.admin.client.get('/api/admin/students?status=suspended')).body), ['Wale Adeyemi']);
    // Same request again: same answer.
    assert.equal((await s.admin.client.post(`/api/admin/students/${s.wale.id}/status`, { status: 'suspended' })).status, 200);

    const back = await s.admin.client.post(`/api/admin/students/${s.wale.id}/status`, { status: 'active' });
    assert.deepEqual(back.body, { id: s.wale.id, status: 'active' });
    const signIn = await new Client(w.app).post('/api/auth/login', { email: s.wale.email, password: 'Correct-Horse-9', remember: false });
    assert.equal(signIn.status, 200);
  });

  it('suspends teachers; a person of the wrong kind or an unknown id is "not found"', async () => {
    assert.equal((await s.admin.client.post(`/api/admin/teachers/${s.ben.id}/status`, { status: 'suspended' })).status, 200);
    assert.equal((await s.ben.client.get('/api/teacher/classes')).status, 401);
    assert.equal((await s.admin.client.post(`/api/admin/teachers/${s.amara.id}/status`, { status: 'suspended' })).status, 404, 'a student is not a teacher');
    assert.equal((await s.admin.client.post(`/api/admin/students/${s.ada.id}/status`, { status: 'suspended' })).status, 404);
    assert.equal((await s.admin.client.post(`/api/admin/teachers/${s.admin.id}/status`, { status: 'suspended' })).status, 404, 'admins cannot be suspended here');
    assert.equal((await s.admin.client.get('/api/me')).status, 200);
    assert.equal((await s.admin.client.post('/api/admin/teachers/00000000-0000-4000-8000-000000000000/status', { status: 'suspended' })).status, 404);
    assert.equal((await s.admin.client.post('/api/admin/teachers/not-a-uuid/status', { status: 'suspended' })).status, 404);
    assert.equal((await s.admin.client.post(`/api/admin/teachers/${s.ben.id}/status`, { status: 'deleted' })).status, 422);
    assert.equal((await s.admin.client.post(`/api/admin/colleagues/${s.ben.id}/status`, { status: 'active' })).status, 422);
    await s.admin.client.post(`/api/admin/teachers/${s.ben.id}/status`, { status: 'active' });
  });

  it('suspends and re-activates a school', async () => {
    const res = await s.admin.client.post(`/api/admin/schools/${s.hillcrest}/status`, { status: 'suspended' });
    assert.deepEqual(res.body, { id: s.hillcrest, status: 'suspended' });
    assert.deepEqual(names((await s.admin.client.get('/api/admin/schools?status=suspended')).body), ['Hillcrest Academy']);
    assert.equal((await s.admin.client.post('/api/admin/schools/00000000-0000-4000-8000-000000000000/status', { status: 'active' })).status, 404);
    await s.admin.client.post(`/api/admin/schools/${s.hillcrest}/status`, { status: 'active' });
  });

  it('writes an audit entry for each change, newest first, with who did it', async () => {
    const res = await s.admin.client.get('/api/admin/audit');
    const entries = res.body['entries'] as Array<{ id: string; at: string; actor: string; action: string }>;
    assert.ok(entries.length >= 6);
    assert.ok(entries.every((e) => e.actor === 'Root Admin' && typeof e.id === 'string' && !Number.isNaN(Date.parse(e.at))));
    assert.equal(entries[0]?.action, 'Re-activated school Hillcrest Academy');
    assert.ok(entries.some((e) => e.action === 'Suspended student Wale Adeyemi'));
    assert.ok(entries.some((e) => e.action === 'Suspended teacher Ben Eze'));
    for (let i = 1; i < entries.length; i++) assert.ok(Date.parse((entries[i - 1] as { at: string }).at) >= Date.parse((entries[i] as { at: string }).at));
  });
});

describe('admin: subscriptions, revenue and reports', () => {
  let s: Seed;
  // Fixed "now" so the monthly series is predictable.
  const NOW = Date.parse('2026-11-15T12:00:00Z');
  const at = (iso: string): Date => new Date(iso);
  before(async () => {
    w = await startWorld();
    s = await seed();
    w.setNow(NOW);
    const a = w.platform.admin;
    // Greenfield: running since June, 800.00/month. Hillcrest: running since September, 300.00/month.
    await a.createSubscription({ subscriberType: 'school', subscriberId: s.greenfield, plan: 'school', seats: 200, amountCents: 80_000, startedAt: at('2026-06-10T00:00:00Z'), renewsAt: at('2026-12-10T00:00:00Z') });
    await a.createSubscription({ subscriberType: 'school', subscriberId: s.hillcrest, plan: 'campus', seats: 50, amountCents: 30_000, startedAt: at('2026-09-02T00:00:00Z'), renewsAt: at('2026-12-02T00:00:00Z') });
    // Amara: Student Pro 8.00, started in October, ended on 5 November (inside the last 30 days).
    const amaraSub = await a.createSubscription({ subscriberType: 'student', subscriberId: s.amara.id, plan: 'pro', amountCents: 800, startedAt: at('2026-10-03T00:00:00Z') });
    await w.db.query(`UPDATE subscriptions SET status = 'canceled', canceled_at = $2, renews_at = NULL WHERE id = $1`, [amaraSub.id, at('2026-11-05T00:00:00Z')]);
    // Wale: past due. Chidi: a trial (not revenue yet).
    await a.createSubscription({ subscriberType: 'student', subscriberId: s.wale.id, plan: 'pro', amountCents: 800, status: 'past_due', startedAt: at('2026-08-20T00:00:00Z') });
    await a.createSubscription({ subscriberType: 'student', subscriberId: s.chidi.id, plan: 'pro', amountCents: 800, status: 'trialing', startedAt: at('2026-11-10T00:00:00Z') });
  });
  after(async () => {
    w.setNow(undefined);
    await w.close();
  });

  it('builds twelve month labels ending in the current month', () => {
    const months = monthEnds(new Date('2026-11-15T12:00:00Z'));
    assert.equal(months.length, 12);
    assert.deepEqual([months[0]?.month, months[0]?.label, months[11]?.month, months[11]?.label], ['2025-12', 'Dec 25', '2026-11', 'Nov 26']);
    assert.equal(months[11]?.end.toISOString(), '2026-11-15T12:00:00.000Z');
    assert.equal(months[10]?.end.toISOString(), '2026-11-01T00:00:00.000Z');
    assert.equal(monthEnds(new Date('2027-01-05T00:00:00Z'))[0]?.month, '2026-02');
  });

  it('lists subscriptions with names, filters, sorts and search', async () => {
    const res = await s.admin.client.get('/api/admin/subscriptions');
    assert.equal(res.body['total'], 5);
    const rows = items(res.body);
    assert.deepEqual(rows.map((r) => r['subscriber']), ['Amara Nwosu', 'Chidi Obi', 'Greenfield College', 'Hillcrest Academy', 'Wale Adeyemi']);
    const amara = rows[0] as Json;
    assert.deepEqual([amara['type'], amara['plan'], amara['status'], amara['renewsAt'], amara['amountCents']], ['student', 'pro', 'canceled', null, 800]);
    const green = rows[2] as Json;
    assert.deepEqual([green['type'], green['seats'], green['amountCents'], green['renewsAt']], ['school', 200, 80_000, '2026-12-10T00:00:00.000Z']);
    assert.deepEqual((await s.admin.client.get('/api/admin/subscriptions?status=past_due')).body['total'], 1);
    assert.deepEqual(items((await s.admin.client.get('/api/admin/subscriptions?filter=campus')).body).map((r) => r['subscriber']), ['Hillcrest Academy']);
    assert.deepEqual(items((await s.admin.client.get('/api/admin/subscriptions?q=wale')).body).map((r) => r['subscriber']), ['Wale Adeyemi']);
    assert.deepEqual(items((await s.admin.client.get('/api/admin/subscriptions?q=green')).body).map((r) => r['subscriber']), ['Greenfield College']);
    assert.equal(items((await s.admin.client.get('/api/admin/subscriptions?sort=amount&dir=desc')).body)[0]?.['subscriber'], 'Greenfield College');
    assert.equal(items((await s.admin.client.get('/api/admin/subscriptions?sort=subscriber&dir=desc')).body)[0]?.['subscriber'], 'Wale Adeyemi');
  });

  it('allows one live subscription per subscriber', async () => {
    await assert.rejects(
      w.platform.admin.createSubscription({ subscriberType: 'school', subscriberId: s.greenfield, plan: 'school', amountCents: 1 }),
      (e: Error & { status?: number }) => e.status === 409,
    );
  });

  it('works out revenue from the subscription records', async () => {
    const res = await s.admin.client.get('/api/admin/revenue');
    assert.equal(res.status, 200);
    const b = res.body;
    assert.equal(b['currency'], 'NGN');
    const months = b['months'] as Array<{ month: string; amountCents: number }>;
    assert.equal(months.length, 12);
    const by = (m: string): number => months.find((x) => x.month === m)?.amountCents ?? -1;
    assert.equal(by('2026-05'), 0);
    assert.equal(by('2026-06'), 80_000);
    assert.equal(by('2026-08'), 80_000, 'Wale started on 20 August but is past due, so is not counted as revenue');
    assert.equal(by('2026-09'), 110_000);
    assert.equal(by('2026-10'), 110_800);
    assert.equal(by('2026-11'), 110_000, 'Amara ended on 5 November; the current month is MRR');
    assert.equal(b['mrrCents'], 110_000);
    assert.equal(b['arrCents'], 1_320_000);
    assert.equal(b['arpuCents'], 55_000);
    assert.equal(b['pastDueCount'], 1);
    assert.equal(b['atRiskCents'], 800);
    assert.equal(b['growthPct'], -0.7);
    assert.equal(b['churnPct'], 25, 'one of the four running 30 days ago has ended');
    assert.deepEqual(b['byPlan'], [
      { plan: 'campus', label: 'School group', amountCents: 30_000, subscribers: 1 },
      { plan: 'school', label: 'School', amountCents: 80_000, subscribers: 1 },
      { plan: 'pro', label: 'Student Pro', amountCents: 0, subscribers: 0 },
    ]);
  });

  it('builds a report of each kind, with a row per record and a width that matches the columns', async () => {
    for (const type of ['schools', 'teachers', 'students', 'subscriptions', 'revenue']) {
      const res = await s.admin.client.get(`/api/admin/reports/${type}?range=all`);
      assert.equal(res.status, 200, type);
      const columns = res.body['columns'] as string[];
      const rows = res.body['rows'] as Array<Array<string | number>>;
      assert.ok(rows.length > 0, type);
      assert.ok(rows.every((r) => r.length === columns.length), type);
      assert.ok(!Number.isNaN(Date.parse(res.body['generatedAt'] as string)));
    }
    const subs = await s.admin.client.get('/api/admin/reports/subscriptions?range=all');
    assert.equal(subs.body['columns'] instanceof Array && (subs.body['columns'] as string[])[4], 'Monthly amount (NGN)');
    assert.equal((subs.body['rows'] as unknown[]).length, 5);
    const students = (await s.admin.client.get('/api/admin/reports/students?range=all')).body['rows'] as Array<Array<string | number>>;
    const amara = students.find((r) => r[0] === 'Amara Nwosu');
    // The server clock is set to 15 November, so "days since active" is the gap from the real sign-in to that date.
    const gap = Math.max(0, Math.floor((NOW - Date.now()) / 86_400_000));
    assert.deepEqual(amara?.slice(1, 7), ['Greenfield College', 'Grade 10', 80, gap, 'School', 'active']);
    assert.equal(students.find((r) => r[0] === 'Chidi Obi')?.[1], 'Independent');
  });

  it('limits a report to the chosen range and records who built it', async () => {
    await w.db.query(`UPDATE schools SET created_at = now() - interval '400 days' WHERE name = 'Hillcrest Academy'`);
    const recent = (await s.admin.client.get('/api/admin/reports/schools?range=90d')).body['rows'] as Array<Array<string | number>>;
    assert.deepEqual(recent.map((r) => r[0]), ['Greenfield College']);
    const all = (await s.admin.client.get('/api/admin/reports/schools?range=all')).body['rows'] as unknown[];
    assert.equal(all.length, 2);
    const audit = (await s.admin.client.get('/api/admin/audit')).body['entries'] as Array<{ action: string }>;
    assert.ok(audit.some((e) => e.action === 'Built the schools report (last 90d)'));
    assert.ok(audit.some((e) => e.action === 'Built the subscriptions report (all time)'));
    assert.equal((await s.admin.client.get('/api/admin/reports/passwords?range=all')).status, 422);
    assert.equal((await s.admin.client.get('/api/admin/reports/schools?range=forever')).status, 422);
    assert.equal((await s.admin.client.get('/api/admin/reports/schools')).status, 422);
  });
});

describe('admin: announcements', () => {
  let s: Seed;
  before(async () => {
    w = await startWorld();
    s = await seed();
  });
  after(async () => w.close());

  const make = (over: Json = {}): Json => ({ title: 'Mock exams start Monday', body: 'Mock exams begin on Monday. Bring a calculator.', audience: 'everyone', level: 'info', ...over });

  it('validates what is published', async () => {
    const bad = await s.admin.client.post('/api/admin/announcements', make({ title: 'Hi', body: 'short' }));
    assert.equal(bad.status, 422);
    const fields = (bad.body['error'] as { fields: Record<string, string> }).fields;
    assert.ok(fields['title'] && fields['body']);
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ audience: 'school' }))).status, 422, 'a school audience needs a school');
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ audience: 'school', schoolId: '00000000-0000-4000-8000-000000000000' }))).status, 422);
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ audience: 'parents' }))).status, 422);
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ level: 'urgent' }))).status, 422);
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ body: 'x'.repeat(601) }))).status, 422);
    assert.equal((await s.admin.client.post('/api/admin/announcements', make({ title: 'Bad\u0000title' }))).status, 422);
  });

  it('publishes to each audience and counts how many people it reaches', async () => {
    const everyone = await s.admin.client.post('/api/admin/announcements', make());
    assert.equal(everyone.status, 200, JSON.stringify(everyone.body));
    assert.deepEqual([everyone.body['audience'], everyone.body['audienceLabel'], everyone.body['status'], everyone.body['reach'], everyone.body['createdBy']], ['everyone', 'Everyone', 'live', 6, 'Root Admin']);
    const teachers = await s.admin.client.post('/api/admin/announcements', make({ title: 'Marking window', audience: 'teachers' }));
    assert.deepEqual([teachers.body['audienceLabel'], teachers.body['reach']], ['All teachers', 3]);
    const students = await s.admin.client.post('/api/admin/announcements', make({ title: 'Quiz streaks', audience: 'students', level: 'important' }));
    assert.deepEqual([students.body['audienceLabel'], students.body['reach']], ['All students', 3]);
    const school = await s.admin.client.post('/api/admin/announcements', make({ title: 'Greenfield assembly', audience: 'school', schoolId: s.greenfield }));
    assert.deepEqual([school.body['audienceLabel'], school.body['reach']], ['Greenfield College', 3]);
    const list = await s.admin.client.get('/api/admin/announcements');
    assert.equal((list.body['announcements'] as unknown[]).length, 4);
    assert.equal((list.body['announcements'] as Json[])[0]?.['title'], 'Greenfield assembly');
  });

  it('shows each person only the banners meant for them, important first', async () => {
    const titles = async (p: Person): Promise<string[]> => ((await p.client.get('/api/announcements')).body['announcements'] as Json[]).map((a) => a['title'] as string);
    assert.deepEqual(await titles(s.amara), ['Quiz streaks', 'Greenfield assembly', 'Mock exams start Monday']);
    assert.deepEqual(await titles(s.chidi), ['Quiz streaks', 'Mock exams start Monday']);
    assert.deepEqual(await titles(s.ada), ['Greenfield assembly', 'Marking window', 'Mock exams start Monday']);
    assert.deepEqual(await titles(s.ben), ['Marking window', 'Mock exams start Monday']);
    const one = ((await s.amara.client.get('/api/announcements')).body['announcements'] as Json[])[0] as Json;
    assert.deepEqual(Object.keys(one).sort(), ['body', 'id', 'level', 'title'], 'only what the banner needs');
    assert.equal((await new Client(w.app).get('/api/announcements')).status, 401);
  });

  it('withdraws an announcement: it disappears for everyone, and doing it twice is harmless', async () => {
    const list = (await s.admin.client.get('/api/admin/announcements')).body['announcements'] as Json[];
    const target = list.find((a) => a['title'] === 'Mock exams start Monday') as Json;
    const res = await s.admin.client.post(`/api/admin/announcements/${target['id'] as string}/withdraw`);
    assert.equal(res.status, 200);
    assert.equal(res.body['status'], 'withdrawn');
    assert.ok(!(((await s.chidi.client.get('/api/announcements')).body['announcements'] as Json[]).some((a) => a['title'] === 'Mock exams start Monday')));
    assert.equal((await s.admin.client.post(`/api/admin/announcements/${target['id'] as string}/withdraw`)).status, 200);
    assert.equal((await s.admin.client.post('/api/admin/announcements/00000000-0000-4000-8000-000000000000/withdraw')).status, 404);
    assert.equal((await s.admin.client.post('/api/admin/announcements/nope/withdraw')).status, 404);
    const audit = (await s.admin.client.get('/api/admin/audit')).body['entries'] as Array<{ action: string }>;
    assert.equal(audit.filter((e) => e.action === 'Withdrew announcement “Mock exams start Monday”').length, 1, 'only the real change is logged');
    assert.ok(audit.some((e) => e.action === 'Published announcement “Greenfield assembly” to Greenfield College'));
  });

  it('stores markup as plain text and returns it untouched (the page only ever uses textContent)', async () => {
    const res = await s.admin.client.post('/api/admin/announcements', make({ title: '<b>Bold</b> & co', body: '<script>alert(1)</script> is just text' }));
    assert.equal(res.status, 200);
    assert.equal(res.body['title'], '<b>Bold</b> & co');
    assert.equal(res.body['body'], '<script>alert(1)</script> is just text');
  });
});

describe('admin: adding and changing schools and people', () => {
  let s: Seed;
  before(async () => {
    w = await startWorld();
    s = await seed();
  });
  after(async () => w.close());

  const SCHOOL = { name: 'Riverside College', city: 'Ibadan', country: 'Nigeria', plan: 'school', status: 'trial', seats: 120 };
  const latest = async (): Promise<unknown> => ((await s.admin.client.get('/api/admin/audit')).body['entries'] as Json[])[0]?.['action'];
  const find = async (kind: string, name: string): Promise<Json | undefined> => items((await s.admin.client.get(`/api/admin/${kind}?q=${encodeURIComponent(name)}`)).body)[0];

  it('refuses everyone but admins', async () => {
    for (const who of [s.ada, s.amara]) {
      assert.equal((await who.client.post('/api/admin/schools', SCHOOL)).status, 403);
      assert.equal((await who.client.put(`/api/admin/schools/${s.greenfield}`, SCHOOL)).status, 403);
      assert.equal((await who.client.post('/api/admin/teachers', { name: 'Eve Eze', email: 'eve@school.test' })).status, 403);
      assert.equal((await who.client.put(`/api/admin/teachers/${s.ben.id}/school`, { schoolId: null })).status, 403);
    }
  });

  it('adds a school, refuses a name in use, and edits it', async () => {
    const made = await s.admin.client.post('/api/admin/schools', SCHOOL);
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.equal(await latest(), 'Added school Riverside College');
    assert.equal((await s.admin.client.post('/api/admin/schools', { ...SCHOOL, name: 'riverside college' })).status, 409);
    assert.equal((await s.admin.client.post('/api/admin/schools', { ...SCHOOL, name: 'X', seats: -1 })).status, 422);
    const url = `/api/admin/schools/${made.body['id'] as string}`;
    assert.equal((await s.admin.client.put(url, { ...SCHOOL, city: 'Oyo', status: 'active', seats: 90 })).status, 200);
    const row = await find('schools', 'Riverside');
    assert.deepEqual([row?.['city'], row?.['status'], row?.['seats']], ['Oyo', 'active', 90]);
    assert.equal((await s.admin.client.put(url, { ...SCHOOL, name: 'Greenfield College' })).status, 409);
    assert.equal((await s.admin.client.put('/api/admin/schools/00000000-0000-4000-8000-000000000000', SCHOOL)).status, 404);
  });

  it('editing never re-activates a suspended school', async () => {
    await s.admin.client.post(`/api/admin/schools/${s.hillcrest}/status`, { status: 'suspended' });
    await s.admin.client.put(`/api/admin/schools/${s.hillcrest}`, { ...SCHOOL, name: 'Hillcrest Academy', status: 'active' });
    assert.equal((await find('schools', 'Hillcrest'))?.['status'], 'suspended');
  });

  it('invites a teacher, who chooses a password from the e-mail and signs in', async () => {
    await w.runner.drain();
    w.mail.sent.length = 0;
    const made = await s.admin.client.post('/api/admin/teachers', { name: 'Tola Ade', email: 'Tola.Ade@school.test', schoolId: s.greenfield });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    assert.deepEqual(Object.keys(made.body).sort(), ['id', 'name']);
    assert.equal(await latest(), 'Invited teacher Tola Ade to Greenfield College');
    assert.equal((await find('teachers', 'Tola'))?.['school'], 'Greenfield College');
    await w.runner.drain();
    assert.deepEqual(w.mail.sent.map((m) => m.to), ['tola.ade@school.test']);
    const token = /token=([A-Za-z0-9_-]+)&new=1/.exec(w.mail.sent[0]?.text ?? '')?.[1];
    const tola = new Client(w.app, '10.9.20.1');
    assert.equal((await tola.post('/api/auth/password/reset', { token, password: 'Tola-Chose-This-1' })).status, 200);
    const inside = await tola.post('/api/auth/login', { email: 'tola.ade@school.test', password: 'Tola-Chose-This-1', remember: false });
    assert.equal((inside.body['user'] as Json)['role'], 'teacher');
    assert.equal((await tola.get('/api/teacher/classes')).status, 200);
  });

  it('does not invite someone who has an account, or to a school that is gone, and makes nothing', async () => {
    assert.equal((await s.admin.client.post('/api/admin/teachers', { name: 'Amara Nwosu', email: s.amara.email })).status, 409);
    const gone = await s.admin.client.post('/api/admin/teachers', { name: 'Never Made', email: 'never@school.test', schoolId: '00000000-0000-4000-8000-000000000000' });
    assert.equal(gone.status, 422);
    assert.equal(await find('teachers', 'Never Made'), undefined);
    assert.equal((await s.admin.client.post('/api/admin/teachers', { name: 'Bad', email: 'nope' })).status, 422);
  });

  it('moves people between schools and out of them', async () => {
    const move = (kind: string, id: string, schoolId: string | null) => s.admin.client.put(`/api/admin/${kind}/${id}/school`, { schoolId });
    assert.equal((await move('students', s.chidi.id, s.greenfield)).status, 200);
    assert.equal(await latest(), 'Moved student Chidi Obi to Greenfield College');
    assert.equal((await find('students', 'Chidi'))?.['school'], 'Greenfield College');
    assert.equal((await move('students', s.chidi.id, null)).status, 200);
    assert.equal((await find('students', 'Chidi'))?.['school'], null);
    assert.equal((await move('teachers', s.chidi.id, s.greenfield)).status, 404, 'a student is not a teacher');
    assert.equal((await move('students', s.admin.id, s.greenfield)).status, 404, 'admins are never moved');
    assert.equal((await move('students', s.chidi.id, '00000000-0000-4000-8000-000000000000')).status, 404);
  });

  it('shows the class a student chose when no other was entered', async () => {
    await w.db.query(`UPDATE users SET level = 'ss2' WHERE id = $1`, [s.chidi.id]);
    assert.equal((await find('students', 'Chidi'))?.['grade'], 'SS 2');
    assert.equal((await find('students', 'Amara'))?.['grade'], 'Grade 10');
  });
});
