import { UUID_RE } from '../../platform/crypto.js';
import { LEVEL_NAMES } from '../../platform/levels.js';
import type { DirectoryEntry, DirectoryRole } from '../auth/index.js';
import { PERSON_STATUSES, type ListQuery, type Plan } from './schemas.js';
import { daysAgo, lastPage, likePattern, MAX_ROWS, oneOf, PAGE_SIZE, pageOfList, type AdminDeps, type Page } from './shared.js';

export interface TeacherRow {
  id: string;
  name: string;
  school: string;
  schoolId: string;
  classes: number;
  students: number;
  lastActiveDays: number;
  status: 'active' | 'suspended';
}

export interface StudentRow {
  id: string;
  name: string;
  school: string | null;
  grade: string;
  average: number | null;
  lastActiveDays: number;
  plan: Plan;
  status: 'active' | 'suspended';
}

/** Rows plus the join date, which reports need and the lists do not show. */
export type TeacherFull = TeacherRow & { joined: Date };
export type StudentFull = StudentRow & { joined: Date };

const TEACHER_SORTS = ['name', 'school', 'classes', 'students', 'active', 'status'] as const;
const STUDENT_SORTS = ['name', 'school', 'average', 'active', 'status'] as const;
/** Sorts the account directory can do itself; the others need data from other modules, so they sort in memory. */
const DIRECTORY_SORTS = ['name', 'status', 'active'] as const;

interface MemberRow {
  user_id: string;
  school_id: string;
  school_name: string;
  school_plan: Plan;
  grade: string | null;
}

async function memberships(deps: AdminDeps, ids: readonly string[]): Promise<Map<string, MemberRow>> {
  if (ids.length === 0) return new Map();
  const rows = await deps.db.query<MemberRow>(
    `SELECT m.user_id, s.id AS school_id, s.name AS school_name, s.plan AS school_plan, m.grade
       FROM school_members m JOIN schools s ON s.id = m.school_id WHERE m.user_id = ANY($1::uuid[])`,
    [ids],
  );
  return new Map(rows.map((r) => [r.user_id, r]));
}

export async function teacherRows(deps: AdminDeps, entries: readonly DirectoryEntry[]): Promise<TeacherFull[]> {
  const ids = entries.map((e) => e.id);
  const [member, summary] = await Promise.all([memberships(deps, ids), deps.classes.teacherSummaries(ids)]);
  const now = deps.now();
  return entries.map((e) => {
    const school = member.get(e.id);
    const stats = summary.get(e.id);
    return {
      id: e.id,
      name: e.name,
      school: school?.school_name ?? 'Independent',
      schoolId: school?.school_id ?? 'none',
      classes: stats?.classes ?? 0,
      students: stats?.students ?? 0,
      lastActiveDays: daysAgo(e.lastActiveAt, e.createdAt, now),
      status: e.status,
      joined: e.createdAt,
    };
  });
}

export async function studentRows(deps: AdminDeps, entries: readonly DirectoryEntry[]): Promise<StudentFull[]> {
  const ids = entries.map((e) => e.id);
  const [member, performance, own] = await Promise.all([
    memberships(deps, ids),
    deps.quizzes.performance(ids),
    ids.length === 0
      ? Promise.resolve([])
      : deps.db.query<{ subscriber_id: string; plan: Plan }>(
          `SELECT subscriber_id, plan FROM subscriptions WHERE subscriber_type = 'student' AND status IN ('active', 'trialing', 'past_due') AND subscriber_id = ANY($1::uuid[])`,
          [ids],
        ),
  ]);
  const ownPlan = new Map(own.map((r) => [r.subscriber_id, r.plan]));
  const now = deps.now();
  return entries.map((e) => {
    const school = member.get(e.id);
    return {
      id: e.id,
      name: e.name,
      school: school?.school_name ?? null,
      grade: school?.grade ?? (e.level ? LEVEL_NAMES[e.level] : 'Not set'),
      average: performance.get(e.id)?.average ?? null,
      lastActiveDays: daysAgo(e.lastActiveAt, e.createdAt, now),
      plan: ownPlan.get(e.id) ?? school?.school_plan ?? 'free',
      status: e.status,
      joined: e.createdAt,
    };
  });
}

interface Narrowing {
  ids?: string[];
  excludeIds?: string[];
  alsoIds?: string[];
}

/** Turns the school filter and the search text into id lists, because school membership lives in this module. */
async function narrow(deps: AdminDeps, role: DirectoryRole, q: ListQuery): Promise<Narrowing | null> {
  const out: Narrowing = {};
  if (q.filter === 'none') {
    out.excludeIds = (await deps.db.query<{ user_id: string }>('SELECT user_id FROM school_members WHERE role = $1', [role])).map((r) => r.user_id);
  } else if (q.filter !== '') {
    if (!UUID_RE.test(q.filter)) return null;
    out.ids = (await deps.db.query<{ user_id: string }>('SELECT user_id FROM school_members WHERE school_id = $1 AND role = $2', [q.filter, role])).map((r) => r.user_id);
  }
  if (q.q !== '') {
    out.alsoIds = (
      await deps.db.query<{ user_id: string }>(
        `SELECT m.user_id FROM school_members m JOIN schools s ON s.id = m.school_id WHERE m.role = $1 AND s.name ILIKE $2`,
        [role, likePattern(q.q)],
      )
    ).map((r) => r.user_id);
  }
  return out;
}

const emptyPage = <T>(page: number): Page<T> => ({ items: [], total: 0, page: Math.max(1, page), pageSize: PAGE_SIZE });

/** Shared by teachers and students: ask the directory, enrich the rows, sort and page. */
async function people<T extends { id: string }>(
  deps: AdminDeps,
  role: DirectoryRole,
  q: ListQuery,
  sorts: readonly string[],
  enrich: (entries: readonly DirectoryEntry[]) => Promise<T[]>,
  keys: Readonly<Record<string, (row: T) => string | number>>,
): Promise<Page<T>> {
  const status = oneOf(q.status, PERSON_STATUSES, 'status');
  const sort = oneOf(q.sort, sorts, 'sort') || 'name';
  const narrowing = await narrow(deps, role, q);
  if (narrowing === null) return emptyPage(q.page);
  const base = {
    role,
    ...(q.q !== '' ? { q: q.q } : {}),
    ...(narrowing.alsoIds ? { alsoIds: narrowing.alsoIds } : {}),
    ...(status !== '' ? { status } : {}),
    ...(narrowing.ids ? { ids: narrowing.ids } : {}),
    ...(narrowing.excludeIds ? { excludeIds: narrowing.excludeIds } : {}),
    dir: q.dir,
  };

  const direct = DIRECTORY_SORTS.find((s) => s === sort);
  if (direct) {
    let at = q.page;
    let found = await deps.auth.directory({ ...base, sort: direct, limit: PAGE_SIZE, offset: (at - 1) * PAGE_SIZE });
    if (found.rows.length === 0 && found.total > 0) {
      at = lastPage(found.total);
      found = await deps.auth.directory({ ...base, sort: direct, limit: PAGE_SIZE, offset: (at - 1) * PAGE_SIZE });
    }
    return { items: await enrich(found.rows), total: found.total, page: at, pageSize: PAGE_SIZE };
  }

  // Sorting by something another module owns (school, classes, students, average): load the matching people
  // (at most MAX_ROWS), enrich them, sort here and cut the page.
  const found = await deps.auth.directory({ ...base, sort: 'name', limit: MAX_ROWS, offset: 0 });
  const rows = await enrich(found.rows);
  const pick = keys[sort];
  const sign = q.dir === 'desc' ? -1 : 1;
  if (pick) {
    rows.sort((a, b) => {
      const x = pick(a);
      const y = pick(b);
      const diff = typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y));
      return diff * sign || a.id.localeCompare(b.id);
    });
  }
  return pageOfList(rows, q.page);
}

export async function listTeachers(deps: AdminDeps, q: ListQuery): Promise<Page<TeacherRow>> {
  const page = await people<TeacherFull>(
    deps, 'teacher', q, TEACHER_SORTS,
    (entries) => teacherRows(deps, entries),
    { name: (t) => t.name.toLowerCase(), school: (t) => t.school.toLowerCase(), classes: (t) => t.classes, students: (t) => t.students },
  );
  return { ...page, items: page.items.map(toTeacher) };
}

export async function listStudents(deps: AdminDeps, q: ListQuery): Promise<Page<StudentRow>> {
  const page = await people<StudentFull>(
    deps, 'student', q, STUDENT_SORTS,
    (entries) => studentRows(deps, entries),
    { name: (s) => s.name.toLowerCase(), school: (s) => (s.school ?? '~').toLowerCase(), average: (s) => s.average ?? -1 },
  );
  return { ...page, items: page.items.map(toStudent) };
}

/** Exactly the fields the dashboard expects, nothing extra. */
const toTeacher = (t: TeacherRow): TeacherRow => ({ id: t.id, name: t.name, school: t.school, schoolId: t.schoolId, classes: t.classes, students: t.students, lastActiveDays: t.lastActiveDays, status: t.status });
const toStudent = (s: StudentRow): StudentRow => ({ id: s.id, name: s.name, school: s.school, grade: s.grade, average: s.average, lastActiveDays: s.lastActiveDays, plan: s.plan, status: s.status });

/** For reports: every matching person (up to MAX_ROWS) since a date. */
export async function allPeople(deps: AdminDeps, role: DirectoryRole, since: Date | null): Promise<{ teachers: TeacherFull[]; students: StudentFull[] }> {
  const found = await deps.auth.directory({ role, ...(since ? { joinedSince: since } : {}), sort: 'joined', dir: 'desc', limit: MAX_ROWS, offset: 0 });
  return role === 'teacher' ? { teachers: await teacherRows(deps, found.rows), students: [] } : { teachers: [], students: await studentRows(deps, found.rows) };
}
