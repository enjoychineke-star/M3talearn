import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, describe, it } from 'node:test';

const DB_URL = process.env['TEST_DATABASE_URL'] ?? 'postgres://m3ta:m3ta@127.0.0.1:5432/m3ta';

async function probePostgres(): Promise<{ available: boolean; reason?: string }> {
  let pg: any;
  try {
    const mod = await import('pg');
    pg = (mod as any).default ?? mod;
  } catch {
    return { available: false, reason: 'pg npm package is not installed (run npm install first)' };
  }
  const client = new pg.Client({ connectionString: DB_URL, connectionTimeoutMillis: 1500 });
  try {
    await client.connect();
    await client.query('SELECT 1');
    await client.end();
    return { available: true };
  } catch (err: any) {
    await client.end().catch(() => undefined);
    return { available: false, reason: `PostgreSQL unavailable at ${DB_URL}: ${err?.message ?? 'connection failed'}` };
  }
}

const probe = await probePostgres();

describe('Live PostgreSQL End-to-End Integration (Phases 1-6)', { skip: probe.available ? false : probe.reason }, () => {
  let w: any;
  let signedInFn: any;

  before(async () => {
    process.env['TEST_DATABASE_URL'] = DB_URL;
    const helpers = await import('./helpers.js');
    signedInFn = helpers.signedIn;
    w = await helpers.startWorld();
  });

  after(async () => {
    if (w) await w.close();
  });

  it('runs real Postgres migrations, Phase 2 schools/CSV import, and Phase 6 universities + accreditation', async () => {
    const admin = await signedInFn(w, 'admin', 'Vice Chancellor');
    const teacher = await signedInFn(w, 'teacher', 'Dr. Okon');

    // Create university via Admin API backed by real Postgres
    const schoolRes = await admin.client.post('/api/schools', {
      name: 'University of Lagos',
      city: 'Lagos',
      country: 'Nigeria',
      plan: 'campus',
      status: 'active',
      seats: 500,
    });
    assert.equal(schoolRes.status, 201, JSON.stringify(schoolRes.body));
    const uniId = schoolRes.body.id as string;

    // Create faculty & department
    const facRes = await admin.client.post(`/api/universities/${uniId}/faculties`, {
      name: 'Faculty of Science',
      code: 'SCI',
      deanName: 'Prof. Adebayo',
    });
    assert.equal(facRes.status, 201);
    const facId = facRes.body.id as string;

    const deptRes = await admin.client.post(`/api/universities/${uniId}/departments`, {
      facultyId: facId,
      name: 'Computer Science',
      code: 'CSC',
      levelRange: '100L-400L',
    });
    assert.equal(deptRes.status, 201);
    const deptId = deptRes.body.id as string;

    // Enroll student & HOD into Postgres department_members
    const enrollRes = await admin.client.post(`/api/universities/${uniId}/departments/${deptId}/members`, {
      email: 'chidi.300l@unilag.edu.ng',
      name: 'Chidi Amadi',
      role: 'student',
      academicLevel: '300L',
      matricNumber: '2024/CSC/001',
    });
    assert.equal(enrollRes.status, 201);
    assert.equal(enrollRes.body.matricNumber, '2024/CSC/001');

    // Verify courseware repository persistence in Postgres
    const repoRes = await teacher.client.post('/api/courseware', {
      institutionId: uniId,
      departmentId: deptId,
      courseCode: 'CSC 301',
      title: 'Algorithms & Complexity',
      academicLevel: '300L',
    });
    assert.equal(repoRes.status, 201);

    // Accreditation SQL aggregation query
    const accRes = await admin.client.get(`/api/universities/${uniId}/accreditation`);
    assert.equal(accRes.status, 200);
    assert.equal(accRes.body.totalDepartments, 1);
    assert.equal(accRes.body.totalUniversityStudents, 1);
  });

  it('persists Phase 5 Paystack checkout & subscription activation in real Postgres', async () => {
    const student = await signedInFn(w, 'student', 'Adaeze Obi');

    const checkout = await student.client.post('/api/payments/checkout', {
      plan: 'pro',
      provider: 'paystack',
    });
    assert.equal(checkout.status, 201);
    const reference = checkout.body.reference as string;

    const verify = await student.client.post(`/api/payments/verify/${encodeURIComponent(reference)}`);
    assert.equal(verify.status, 200);
    assert.equal(verify.body.status, 'successful');
    assert.equal(verify.body.plan, 'pro');

    const sub = await student.client.get('/api/subscriptions/me');
    assert.equal(sub.status, 200);
    assert.equal(sub.body.plan, 'pro');
    assert.equal(sub.body.entitlements.voiceTutoringEnabled, true);
  });

  it('executes Phase 4 AI Analytics endpoints against real Postgres tables', async () => {
    const student = await signedInFn(w, 'student', 'Kemi Ade');

    const [bench, ew, macro] = await Promise.all([
      student.client.get('/api/analytics/benchmarks?tz=Africa/Lagos'),
      student.client.get('/api/analytics/early-warning?tz=Africa/Lagos'),
      student.client.get('/api/analytics/macro-heatmap'),
    ]);

    assert.equal(bench.status, 200);
    assert.ok(typeof bench.body.nationalPercentile === 'number');

    assert.equal(ew.status, 200);
    assert.ok(['low', 'moderate', 'high', 'critical'].includes(ew.body.riskLevel as string));

    assert.equal(macro.status, 200);
    assert.ok((macro.body.totalTopicsAssessed as number) > 0);
  });

  it('executes LTI 1.3 platform registration, HMAC launch, and grade passback in Postgres', async () => {
    const admin = await signedInFn(w, 'admin', 'LMS Admin');
    const uni = await w.platform.admin.createSchool({
      name: 'Covenant University',
      city: 'Ota',
      country: 'Nigeria',
      plan: 'campus',
      status: 'active',
      seats: 1000,
    });

    const issuer = 'https://moodle.cu.edu.ng';
    const clientId = 'cu-moodle-client';
    const deploymentId = 'deploy-01';
    const secret = 'moodle_lti_hmac_secret';

    const plat = await admin.client.post('/api/integrations/lti/platforms', {
      institutionId: uni.id,
      platformType: 'moodle',
      issuer,
      clientId,
      deploymentId,
      authLoginUrl: `${issuer}/mod/lti/auth.php`,
      authTokenUrl: `${issuer}/mod/lti/token.php`,
      jwksUrl: `${issuer}/mod/lti/certs.php`,
      sharedSecret: secret,
    });
    assert.equal(plat.status, 201);

    const subject = 'cu_stu_101';
    const email = 'damilola@cu.edu.ng';
    const sig = createHmac('sha256', secret)
      .update(`${issuer}|${clientId}|${deploymentId}|${subject}|${email}`)
      .digest('hex');

    const launch = await admin.client.post('/api/integrations/lti/launch', {
      issuer,
      clientId,
      deploymentId,
      subject,
      email,
      name: 'Damilola S.',
      roles: ['http://purl.imsglobal.org/vocab/lis/v2/membership#Learner'],
      contextCourseCode: 'CSC 201',
      signature: sig,
    });
    assert.equal(launch.status, 200);
    assert.equal(launch.body.authenticated, true);
    assert.equal(launch.body.user.role, 'student');
  });
});
