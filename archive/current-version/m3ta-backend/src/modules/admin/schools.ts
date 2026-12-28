import { z } from 'zod';
import { UUID_RE } from '../../platform/crypto.js';
import { conflict, notFound, validation } from '../../platform/errors.js';
import { isUniqueViolation } from '../../platform/db.js';
import { ACCOUNT_STATUSES, PLANS, type ListQuery, type Plan } from './schemas.js';
import { lastPage, likePattern, oneOf, PAGE_SIZE, sortDirection, Where, type AdminDeps, type Page } from './shared.js';

export interface SchoolRow {
  id: string;
  name: string;
  city: string;
  country: string;
  plan: Plan;
  status: 'active' | 'trial' | 'suspended';
  seats: number;
  teachers: number;
  students: number;
  /** Mean of the students' quiz averages, or null before anyone has taken a quiz. */
  avgScore: number | null;
  createdAt: string;
}

interface SchoolDb {
  id: string;
  name: string;
  city: string;
  country: string;
  plan: Plan;
  status: 'active' | 'trial' | 'suspended';
  seats: number;
  teachers: number;
  students: number;
  created_at: Date;
}

const SORTS: Readonly<Record<string, string>> = {
  name: 'lower(name)',
  plan: `CASE plan WHEN 'free' THEN 0 WHEN 'pro' THEN 1 WHEN 'school' THEN 2 ELSE 3 END`,
  students: 'students',
  teachers: 'teachers',
  status: 'status',
  joined: 'created_at',
};

const WITH_COUNTS = `
  SELECT s.*,
         (SELECT count(*) FROM school_members m WHERE m.school_id = s.id AND m.role = 'teacher') AS teachers,
         (SELECT count(*) FROM school_members m WHERE m.school_id = s.id AND m.role = 'student') AS students
    FROM schools s`;

/** Average quiz score per school, from the quizzes module. */
async function averages(deps: AdminDeps, schoolIds: readonly string[]): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (schoolIds.length === 0) return out;
  const members = await deps.db.query<{ school_id: string; user_id: string }>(
    `SELECT school_id, user_id FROM school_members WHERE role = 'student' AND school_id = ANY($1::uuid[])`,
    [schoolIds],
  );
  const performance = await deps.quizzes.performance(members.map((m) => m.user_id));
  const sums = new Map<string, { total: number; n: number }>();
  for (const m of members) {
    const average = performance.get(m.user_id)?.average;
    if (average === null || average === undefined) continue;
    const entry = sums.get(m.school_id) ?? { total: 0, n: 0 };
    entry.total += average;
    entry.n += 1;
    sums.set(m.school_id, entry);
  }
  for (const [id, { total, n }] of sums) out.set(id, Math.round(total / n));
  return out;
}

async function toRows(deps: AdminDeps, rows: readonly SchoolDb[]): Promise<SchoolRow[]> {
  const avg = await averages(deps, rows.map((r) => r.id));
  return rows.map((r) => ({
    id: r.id, name: r.name, city: r.city, country: r.country, plan: r.plan, status: r.status, seats: r.seats,
    teachers: r.teachers, students: r.students, avgScore: avg.get(r.id) ?? null, createdAt: r.created_at.toISOString(),
  }));
}

export async function listSchools(deps: AdminDeps, q: ListQuery): Promise<Page<SchoolRow>> {
  const status = oneOf(q.status, ACCOUNT_STATUSES, 'status');
  const plan = oneOf(q.filter, PLANS, 'filter');
  const sort = q.sort === '' ? 'name' : (SORTS[q.sort] ? q.sort : null);
  if (sort === null) throw validation('Some of the details look wrong.', { sort: `Use one of: ${Object.keys(SORTS).join(', ')}.` });
  const where = new Where();
  if (status !== '') where.add((b) => `status = ${b(status)}`);
  if (plan !== '') where.add((b) => `plan = ${b(plan)}`);
  if (q.q !== '') where.add((b) => { const p = b(likePattern(q.q)); return `(name ILIKE ${p} OR city ILIKE ${p})`; });
  const total = (await deps.db.first<{ n: number }>(`SELECT count(*) AS n FROM schools WHERE ${where.sql}`, where.params))?.n ?? 0;
  const at = Math.min(q.page, lastPage(total));
  const limit = where.bind(PAGE_SIZE);
  const offset = where.bind((at - 1) * PAGE_SIZE);
  const rows = await deps.db.query<SchoolDb>(
    `SELECT * FROM (${WITH_COUNTS}) s WHERE ${where.sql} ORDER BY ${SORTS[sort]} ${sortDirection(q.dir)}, id LIMIT ${limit} OFFSET ${offset}`,
    where.params,
  );
  return { items: await toRows(deps, rows), total, page: at, pageSize: PAGE_SIZE };
}

/** Everything for a report (at most `limit` schools created since a date). */
export async function schoolsSince(deps: AdminDeps, since: Date | null, limit: number): Promise<SchoolRow[]> {
  const rows = await deps.db.query<SchoolDb>(
    `SELECT * FROM (${WITH_COUNTS}) s WHERE ($1::timestamptz IS NULL OR created_at >= $1) ORDER BY created_at DESC, id LIMIT $2`,
    [since, limit],
  );
  return toRows(deps, rows);
}

export async function schoolOptions(deps: AdminDeps): Promise<{ schools: Array<{ id: string; name: string }> }> {
  const rows = await deps.db.query<{ id: string; name: string }>('SELECT id, name FROM schools ORDER BY lower(name), id LIMIT 1000');
  return { schools: rows };
}

export interface NewSchool {
  readonly name: string;
  readonly city?: string;
  readonly country?: string;
  readonly plan?: Plan;
  readonly status?: 'active' | 'trial';
  readonly seats?: number;
}

/** Used by the CLI and tests: schools are set up by an operator for now, not through the dashboard. */
export async function createSchool(deps: AdminDeps, input: NewSchool): Promise<{ id: string; name: string }> {
  const name = input.name.trim();
  if (name.length < 2 || name.length > 120) throw validation('School names are 2 to 120 characters.', { name: 'Use 2 to 120 characters.' });
  try {
    const row = await deps.db.first<{ id: string; name: string }>(
      'INSERT INTO schools (name, city, country, plan, status, seats) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id, name',
      [name, input.city?.trim() ?? '', input.country?.trim() ?? '', input.plan ?? 'school', input.status ?? 'trial', input.seats ?? 0],
    );
    if (!row) throw new Error('insert failed');
    return row;
  } catch (error) {
    if (isUniqueViolation(error)) throw conflict('A school with that name already exists.');
    throw error;
  }
}

/** Puts a teacher or student in a school (moving them if they were in another). */
export async function assignMember(deps: AdminDeps, input: { userId: string; role: 'teacher' | 'student'; schoolId: string; grade?: string }): Promise<void> {
  if (!UUID_RE.test(input.schoolId) || !UUID_RE.test(input.userId)) throw notFound('No such school.');
  const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [input.schoolId]);
  if (!school) throw notFound('No such school.');
  const grade = input.grade?.trim() ?? '';
  await deps.db.query(
    `INSERT INTO school_members (user_id, school_id, role, grade) VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET school_id = EXCLUDED.school_id, role = EXCLUDED.role, grade = EXCLUDED.grade, added_at = now()`,
    [input.userId, input.schoolId, input.role, grade === '' ? null : grade.slice(0, 40)],
  );
}

/** Finds a school by id or exact name (case-insensitive). */
export async function findSchool(deps: AdminDeps, nameOrId: string): Promise<{ id: string; name: string } | null> {
  const row = UUID_RE.test(nameOrId)
    ? await deps.db.first<{ id: string; name: string }>('SELECT id, name FROM schools WHERE id = $1', [nameOrId])
    : await deps.db.first<{ id: string; name: string }>('SELECT id, name FROM schools WHERE lower(name) = lower($1)', [nameOrId.trim()]);
  return row ?? null;
}

export const addTeacherBody = z.object({
  email: z.string().trim().email().toLowerCase(),
  name: z.string().trim().min(1).max(120).optional(),
});
export type AddTeacherBody = z.infer<typeof addTeacherBody>;

export async function schoolOverview(deps: AdminDeps, schoolId: string): Promise<{
  school: {
    id: string;
    name: string;
    city: string;
    country: string;
    plan: Plan;
    status: 'active' | 'trial' | 'suspended';
    seats: number;
    createdAt: string;
  };
  metrics: {
    totalStudents: number;
    activeTeachers: number;
    activeClasses: number;
    averageScore: number | null;
  };
}> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  const school = await deps.db.first<SchoolDb>('SELECT * FROM schools WHERE id = $1', [schoolId]);
  if (!school) throw notFound('No such school.');

  const members = await deps.db.query<{ user_id: string; role: 'teacher' | 'student'; grade: string | null }>(
    'SELECT user_id, role, grade FROM school_members WHERE school_id = $1',
    [schoolId],
  );

  const teacherIds = members.filter((m) => m.role === 'teacher').map((m) => m.user_id);
  const studentIds = members.filter((m) => m.role === 'student').map((m) => m.user_id);

  const [classesList, avgMap] = await Promise.all([
    deps.classes.listByTeacherIds(teacherIds),
    averages(deps, [schoolId]),
  ]);

  return {
    school: {
      id: school.id,
      name: school.name,
      city: school.city,
      country: school.country,
      plan: school.plan,
      status: school.status,
      seats: school.seats,
      createdAt: school.created_at.toISOString(),
    },
    metrics: {
      totalStudents: studentIds.length,
      activeTeachers: teacherIds.length,
      activeClasses: classesList.length,
      averageScore: avgMap.get(schoolId) ?? null,
    },
  };
}

export async function addSchoolTeacher(deps: AdminDeps, schoolId: string, input: AddTeacherBody): Promise<{
  teacherId: string;
  name: string;
  email: string;
  schoolId: string;
}> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [schoolId]);
  if (!school) throw notFound('No such school.');

  let user = await deps.auth.findByEmail(input.email);
  if (!user) {
    const teacherName = input.name || input.email.split('@')[0]!;
    user = await deps.auth.createUser({
      email: input.email,
      name: teacherName,
      role: 'teacher',
      password: 'TempPassword123!',
    });
  }

  await assignMember(deps, {
    userId: user.id,
    role: 'teacher',
    schoolId,
  });

  return {
    teacherId: user.id,
    name: user.name,
    email: user.email,
    schoolId,
  };
}

export async function listSchoolClasses(deps: AdminDeps, schoolId: string): Promise<{
  classes: Array<{
    id: string;
    teacherId: string;
    teacherName: string;
    name: string;
    subject: string;
    code: string;
    studentCount: number;
  }>;
}> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  const school = await deps.db.first<{ id: string }>('SELECT id FROM schools WHERE id = $1', [schoolId]);
  if (!school) throw notFound('No such school.');

  const teacherRows = await deps.db.query<{ user_id: string }>(
    `SELECT user_id FROM school_members WHERE school_id = $1 AND role = 'teacher'`,
    [schoolId],
  );
  const teacherIds = teacherRows.map((r) => r.user_id);
  if (teacherIds.length === 0) return { classes: [] };

  const [classesList, namesMap] = await Promise.all([
    deps.classes.listByTeacherIds(teacherIds),
    deps.auth.userNames(teacherIds),
  ]);

  return {
    classes: classesList.map((c) => ({
      ...c,
      teacherName: namesMap.get(c.teacherId) ?? 'Teacher',
    })),
  };
}

export async function getMemberSchool(deps: AdminDeps, userId: string): Promise<{
  school: SchoolRow | null;
  role: 'teacher' | 'student' | null;
  grade: string | null;
}> {
  const member = await deps.db.first<{ school_id: string; role: 'teacher' | 'student'; grade: string | null }>(
    'SELECT school_id, role, grade FROM school_members WHERE user_id = $1',
    [userId],
  );
  if (!member) return { school: null, role: null, grade: null };
  const rows = await deps.db.query<SchoolDb>(
    `SELECT * FROM (${WITH_COUNTS}) s WHERE s.id = $1`,
    [member.school_id],
  );
  const schoolRows = await toRows(deps, rows);
  return {
    school: schoolRows[0] ?? null,
    role: member.role,
    grade: member.grade,
  };
}

export interface SchoolStudentRiskItem {
  readonly userId: string;
  readonly name: string;
  readonly grade: string | null;
  readonly averageScore: number | null;
  readonly riskLevel: 'critical' | 'high' | 'moderate' | 'low';
  readonly riskFactor: string;
}

export interface SchoolEarlyWarningReport {
  readonly schoolId: string;
  readonly schoolName: string;
  readonly totalStudents: number;
  readonly atRiskCount: number;
  readonly atRiskPercent: number;
  readonly students: readonly SchoolStudentRiskItem[];
}

export async function schoolEarlyWarning(deps: AdminDeps, schoolId: string): Promise<SchoolEarlyWarningReport> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such school.');
  const school = await deps.db.first<{ id: string; name: string }>(
    'SELECT id, name FROM schools WHERE id = $1',
    [schoolId],
  );
  if (!school) throw notFound('No such school.');

  const members = await deps.db.query<{ user_id: string; grade: string | null }>(
    "SELECT user_id, grade FROM school_members WHERE school_id = $1 AND role = 'student'",
    [schoolId],
  );
  const studentIds = members.map((m) => m.user_id);
  const [names, performance] = await Promise.all([
    deps.auth.userNames(studentIds),
    deps.quizzes.performance(studentIds),
  ]);

  const students: SchoolStudentRiskItem[] = [];
  let atRiskCount = 0;

  for (const m of members) {
    const id = m.user_id;
    const name = names.get(id) ?? 'Student';
    const perf = performance.get(id);
    const avg = perf?.average ?? null;
    let riskLevel: SchoolStudentRiskItem['riskLevel'] = 'low';
    let riskFactor = 'Performance consistent with grade targets.';

    if (avg === null) {
      riskLevel = 'moderate';
      riskFactor = 'Zero completed diagnostic quizzes in recorded period.';
      atRiskCount++;
    } else if (avg < 40) {
      riskLevel = 'critical';
      riskFactor = `Critically low quiz average (${avg}%) below exam failure threshold.`;
      atRiskCount++;
    } else if (avg < 50) {
      riskLevel = 'high';
      riskFactor = `Sub-credit average (${avg}%) at risk of failing WAEC credit criteria.`;
      atRiskCount++;
    } else if (avg < 60) {
      riskLevel = 'moderate';
      riskFactor = `Borderline quiz average (${avg}%).`;
    }

    students.push({
      userId: id,
      name,
      grade: m.grade,
      averageScore: avg,
      riskLevel,
      riskFactor,
    });
  }

  const order: Record<SchoolStudentRiskItem['riskLevel'], number> = {
    critical: 0,
    high: 1,
    moderate: 2,
    low: 3,
  };
  students.sort((a, b) => order[a.riskLevel] - order[b.riskLevel] || (a.averageScore ?? 0) - (b.averageScore ?? 0));

  const atRiskPercent = studentIds.length > 0 ? Math.round((atRiskCount / studentIds.length) * 100) : 0;

  return {
    schoolId: school.id,
    schoolName: school.name,
    totalStudents: studentIds.length,
    atRiskCount,
    atRiskPercent,
    students,
  };
}
