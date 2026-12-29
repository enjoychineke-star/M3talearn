import { UUID_RE } from '../../platform/crypto.js';
import { conflict, notFound, validation } from '../../platform/errors.js';
import { isUniqueViolation } from '../../platform/db.js';
import type { Db } from '../../platform/db.js';
import { ACCOUNT_STATUSES, PLANS, type ListQuery, type Plan, type SchoolInput } from './schemas.js';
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

/** Changes a school's details. A suspended school stays suspended. */
export async function updateSchool(db: Db, id: string, input: SchoolInput): Promise<{ id: string; name: string }> {
  if (!UUID_RE.test(id)) throw notFound('That school no longer exists.');
  try {
    const row = await db.first<{ id: string; name: string }>(
      `UPDATE schools SET name = $2, city = $3, country = $4, plan = $5, seats = $6, status = CASE WHEN status = 'suspended' THEN status ELSE $7 END WHERE id = $1 RETURNING id, name`,
      [id, input.name, input.city, input.country, input.plan, input.seats, input.status],
    );
    if (!row) throw notFound('That school no longer exists.');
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

export interface Membership {
  readonly schoolId: string;
  readonly school: string;
  readonly status: 'active' | 'trial' | 'suspended';
  readonly seats: number;
  readonly students: number;
  /** 1 for the student who joined first. 0 for a teacher. */
  readonly place: number;
}

export async function membership(db: Db, userId: string): Promise<Membership | null> {
  const row = await db.first<{ school_id: string; name: string; status: Membership['status']; seats: number; students: number; place: number }>(
    `SELECT s.id AS school_id, s.name, s.status, s.seats,
            (SELECT count(*) FROM school_members x WHERE x.school_id = s.id AND x.role = 'student') AS students,
            CASE WHEN m.role = 'student' THEN (SELECT count(*) FROM school_members x WHERE x.school_id = s.id AND x.role = 'student' AND (x.added_at, x.user_id) <= (m.added_at, m.user_id)) ELSE 0 END AS place
       FROM school_members m JOIN schools s ON s.id = m.school_id WHERE m.user_id = $1`,
    [userId],
  );
  return row ? { schoolId: row.school_id, school: row.name, status: row.status, seats: row.seats, students: row.students, place: row.place } : null;
}
