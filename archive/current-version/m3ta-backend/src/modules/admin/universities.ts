import { z } from 'zod';
import { UUID_RE } from '../../platform/crypto.js';
import { conflict, notFound } from '../../platform/errors.js';
import { isUniqueViolation } from '../../platform/db.js';
import { audit, type AdminDeps } from './shared.js';

export const createFacultyBody = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(20),
  deanName: z.string().trim().max(120).optional().default(''),
});
export type CreateFacultyBody = z.infer<typeof createFacultyBody>;

export const createDepartmentBody = z.object({
  facultyId: z.string().uuid(),
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(20),
  levelRange: z.string().trim().min(2).max(40).optional().default('100L-400L'),
});
export type CreateDepartmentBody = z.infer<typeof createDepartmentBody>;

export const enrollDepartmentMemberBody = z.object({
  email: z.string().email(),
  name: z.string().trim().min(1).max(120).optional(),
  role: z.enum(['student', 'lecturer', 'hod']).default('student'),
  academicLevel: z.string().trim().min(2).max(20).optional(),
  matricNumber: z.string().trim().min(3).max(40).optional(),
});
export type EnrollDepartmentMemberBody = z.infer<typeof enrollDepartmentMemberBody>;

export interface FacultyRecord {
  readonly id: string;
  readonly schoolId: string;
  readonly name: string;
  readonly code: string;
  readonly deanName: string;
  readonly departmentCount: number;
  readonly createdAt: string;
}

export interface DepartmentRecord {
  readonly id: string;
  readonly schoolId: string;
  readonly facultyId: string;
  readonly facultyName: string;
  readonly name: string;
  readonly code: string;
  readonly levelRange: string;
  readonly studentCount: number;
  readonly lecturerCount: number;
  readonly createdAt: string;
}

export interface DepartmentAccreditationMetric {
  readonly departmentId: string;
  readonly departmentName: string;
  readonly departmentCode: string;
  readonly facultyName: string;
  readonly totalStudents: number;
  readonly totalFacultyStaff: number;
  readonly studentFacultyRatio: string;
  readonly averageCompetencyScore: number | null;
  readonly creditPassRatePercent: number;
  readonly accreditationStatus: 'accredited_ready' | 'provisional' | 'remediation_required';
}

export interface UniversityAccreditationReport {
  readonly universityId: string;
  readonly universityName: string;
  readonly totalFaculties: number;
  readonly totalDepartments: number;
  readonly totalUniversityStudents: number;
  readonly overallReadinessScore: number;
  readonly institutionalStatus: 'accredited_ready' | 'provisional' | 'remediation_required';
  readonly departments: readonly DepartmentAccreditationMetric[];
  readonly recommendations: readonly string[];
  readonly generatedAt: string;
}

async function assertUniversityExists(deps: AdminDeps, schoolId: string): Promise<{ id: string; name: string }> {
  if (!UUID_RE.test(schoolId)) throw notFound('No such university institution.');
  const row = await deps.db.first<{ id: string; name: string }>('SELECT id, name FROM schools WHERE id = $1', [schoolId]);
  if (!row) throw notFound('No such university institution.');
  return row;
}

export async function createFaculty(
  deps: AdminDeps,
  schoolId: string,
  input: CreateFacultyBody,
): Promise<FacultyRecord> {
  const school = await assertUniversityExists(deps, schoolId);
  try {
    const row = await deps.db.first<{
      id: string;
      school_id: string;
      name: string;
      code: string;
      dean_name: string;
      created_at: Date;
    }>(
      `INSERT INTO university_faculties (school_id, name, code, dean_name)
       VALUES ($1, $2, $3, $4)
       RETURNING id, school_id, name, code, dean_name, created_at`,
      [school.id, input.name, input.code.toUpperCase(), input.deanName ?? ''],
    );
    if (!row) throw new Error('Failed to create faculty');
    await audit(deps.db, { userId: school.id, name: school.name }, `Created faculty ${row.code} - ${row.name}`);
    return {
      id: row.id,
      schoolId: row.school_id,
      name: row.name,
      code: row.code,
      deanName: row.dean_name,
      departmentCount: 0,
      createdAt: new Date(row.created_at).toISOString(),
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(`Faculty code ${input.code} already exists at ${school.name}.`);
    }
    throw error;
  }
}

export async function listFaculties(deps: AdminDeps, schoolId: string): Promise<FacultyRecord[]> {
  await assertUniversityExists(deps, schoolId);
  const rows = await deps.db.query<{
    id: string;
    school_id: string;
    name: string;
    code: string;
    dean_name: string;
    dept_count: number;
    created_at: Date;
  }>(
    `SELECT f.id, f.school_id, f.name, f.code, f.dean_name, f.created_at,
            (SELECT count(*)::int FROM university_departments d WHERE d.faculty_id = f.id) AS dept_count
       FROM university_faculties f
      WHERE f.school_id = $1
      ORDER BY f.name ASC`,
    [schoolId],
  );
  return rows.map((r) => ({
    id: r.id,
    schoolId: r.school_id,
    name: r.name,
    code: r.code,
    deanName: r.dean_name,
    departmentCount: r.dept_count ?? 0,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function createDepartment(
  deps: AdminDeps,
  schoolId: string,
  input: CreateDepartmentBody,
): Promise<DepartmentRecord> {
  const school = await assertUniversityExists(deps, schoolId);
  const faculty = await deps.db.first<{ id: string; name: string }>(
    'SELECT id, name FROM university_faculties WHERE id = $1 AND school_id = $2',
    [input.facultyId, school.id],
  );
  if (!faculty) throw notFound('No such faculty in this university.');

  try {
    const row = await deps.db.first<{
      id: string;
      school_id: string;
      faculty_id: string;
      name: string;
      code: string;
      level_range: string;
      created_at: Date;
    }>(
      `INSERT INTO university_departments (school_id, faculty_id, name, code, level_range)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id, school_id, faculty_id, name, code, level_range, created_at`,
      [school.id, faculty.id, input.name, input.code.toUpperCase(), input.levelRange],
    );
    if (!row) throw new Error('Failed to create department');
    await audit(deps.db, { userId: school.id, name: school.name }, `Created department ${row.code} - ${row.name}`);
    return {
      id: row.id,
      schoolId: row.school_id,
      facultyId: row.faculty_id,
      facultyName: faculty.name,
      name: row.name,
      code: row.code,
      levelRange: row.level_range,
      studentCount: 0,
      lecturerCount: 0,
      createdAt: new Date(row.created_at).toISOString(),
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(`Department code ${input.code} already exists in ${school.name}.`);
    }
    throw error;
  }
}

export async function listDepartments(
  deps: AdminDeps,
  schoolId: string,
  facultyId?: string,
): Promise<DepartmentRecord[]> {
  await assertUniversityExists(deps, schoolId);
  const params: unknown[] = [schoolId];
  let filter = '';
  if (facultyId && UUID_RE.test(facultyId)) {
    params.push(facultyId);
    filter = ` AND d.faculty_id = $${params.length}`;
  }

  const rows = await deps.db.query<{
    id: string;
    school_id: string;
    faculty_id: string;
    faculty_name: string;
    name: string;
    code: string;
    level_range: string;
    student_count: number;
    lecturer_count: number;
    created_at: Date;
  }>(
    `SELECT d.id, d.school_id, d.faculty_id, f.name AS faculty_name, d.name, d.code, d.level_range, d.created_at,
            (SELECT count(*)::int FROM department_members m WHERE m.department_id = d.id AND m.role = 'student') AS student_count,
            (SELECT count(*)::int FROM department_members m WHERE m.department_id = d.id AND m.role IN ('lecturer', 'hod')) AS lecturer_count
       FROM university_departments d
       JOIN university_faculties f ON f.id = d.faculty_id
      WHERE d.school_id = $1${filter}
      ORDER BY d.name ASC`,
    params,
  );

  return rows.map((r) => ({
    id: r.id,
    schoolId: r.school_id,
    facultyId: r.faculty_id,
    facultyName: r.faculty_name,
    name: r.name,
    code: r.code,
    levelRange: r.level_range,
    studentCount: r.student_count ?? 0,
    lecturerCount: r.lecturer_count ?? 0,
    createdAt: new Date(r.created_at).toISOString(),
  }));
}

export async function enrollDepartmentMember(
  deps: AdminDeps,
  schoolId: string,
  departmentId: string,
  input: EnrollDepartmentMemberBody,
): Promise<{
  userId: string;
  name: string;
  email: string;
  schoolId: string;
  departmentId: string;
  role: 'student' | 'lecturer' | 'hod';
  academicLevel: string | null;
  matricNumber: string | null;
}> {
  const school = await assertUniversityExists(deps, schoolId);
  if (!UUID_RE.test(departmentId)) throw notFound('No such academic department.');
  const dept = await deps.db.first<{ id: string; faculty_id: string; name: string }>(
    'SELECT id, faculty_id, name FROM university_departments WHERE id = $1 AND school_id = $2',
    [departmentId, school.id],
  );
  if (!dept) throw notFound('No such academic department in this university.');

  const authRole = input.role === 'student' ? 'student' : 'teacher';
  let user = await deps.auth.findByEmail(input.email);
  if (!user) {
    const displayName = input.name || input.email.split('@')[0]!;
    user = await deps.auth.createUser({
      email: input.email,
      name: displayName,
      role: authRole,
      password: 'CampusTempPassword123!',
    });
  }

  await deps.db.query(
    `INSERT INTO department_members (user_id, school_id, faculty_id, department_id, role, academic_level, matric_number)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     ON CONFLICT (user_id) DO UPDATE SET
       school_id = EXCLUDED.school_id,
       faculty_id = EXCLUDED.faculty_id,
       department_id = EXCLUDED.department_id,
       role = EXCLUDED.role,
       academic_level = EXCLUDED.academic_level,
       matric_number = EXCLUDED.matric_number`,
    [
      user.id,
      school.id,
      dept.faculty_id,
      dept.id,
      input.role,
      input.academicLevel ?? null,
      input.matricNumber ?? null,
    ],
  );

  // Also register university membership in school_members for billing/seat tracking
  await deps.db.query(
    `INSERT INTO school_members (user_id, school_id, role, grade)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (user_id) DO UPDATE SET school_id = EXCLUDED.school_id, role = EXCLUDED.role, grade = EXCLUDED.grade`,
    [user.id, school.id, authRole, input.academicLevel ?? null],
  );

  await audit(
    deps.db,
    { userId: user.id, name: user.name },
    `Enrolled ${input.role} ${user.name} into department ${dept.name} (${school.name})`,
  );

  return {
    userId: user.id,
    name: user.name,
    email: input.email,
    schoolId: school.id,
    departmentId: dept.id,
    role: input.role,
    academicLevel: input.academicLevel ?? null,
    matricNumber: input.matricNumber ?? null,
  };
}

export async function getAccreditationReport(
  deps: AdminDeps,
  schoolId: string,
): Promise<UniversityAccreditationReport> {
  const school = await assertUniversityExists(deps, schoolId);
  const [faculties, departments, members] = await Promise.all([
    deps.db.query<{ id: string }>('SELECT id FROM university_faculties WHERE school_id = $1', [school.id]),
    deps.db.query<{ id: string; faculty_id: string; faculty_name: string; name: string; code: string }>(
      `SELECT d.id, d.faculty_id, f.name AS faculty_name, d.name, d.code
         FROM university_departments d
         JOIN university_faculties f ON f.id = d.faculty_id
        WHERE d.school_id = $1
        ORDER BY d.code ASC`,
      [school.id],
    ),
    deps.db.query<{ user_id: string; department_id: string; role: 'student' | 'lecturer' | 'hod' }>(
      'SELECT user_id, department_id, role FROM department_members WHERE school_id = $1',
      [school.id],
    ),
  ]);

  const studentIds = members.filter((m) => m.role === 'student').map((m) => m.user_id);
  const performance = await deps.quizzes.performance(studentIds);

  const deptMetrics: DepartmentAccreditationMetric[] = [];
  let readinessAccum = 0;
  const recommendations: string[] = [];

  for (const dept of departments) {
    const deptMembers = members.filter((m) => m.department_id === dept.id);
    const deptStudents = deptMembers.filter((m) => m.role === 'student');
    const deptStaff = deptMembers.filter((m) => m.role === 'lecturer' || m.role === 'hod');

    let scoreSum = 0;
    let assessedCount = 0;
    let passedCount = 0;

    for (const st of deptStudents) {
      const avg = performance.get(st.user_id)?.average;
      if (avg === null || avg === undefined) continue;
      assessedCount++;
      scoreSum += avg;
      if (avg >= 50) passedCount++;
    }

    const averageCompetencyScore = assessedCount > 0 ? Math.round(scoreSum / assessedCount) : null;
    const creditPassRatePercent = assessedCount > 0 ? Math.round((passedCount / assessedCount) * 100) : 0;

    const ratioText =
      deptStaff.length > 0
        ? `${Math.max(1, Math.round(deptStudents.length / deptStaff.length))}:1`
        : `${deptStudents.length}:0`;

    let accreditationStatus: DepartmentAccreditationMetric['accreditationStatus'];
    if (assessedCount === 0) {
      accreditationStatus = deptStaff.length > 0 ? 'provisional' : 'remediation_required';
      readinessAccum += deptStaff.length > 0 ? 60 : 30;
    } else if (creditPassRatePercent >= 70 && deptStaff.length >= 1) {
      accreditationStatus = 'accredited_ready';
      readinessAccum += Math.min(100, Math.round((creditPassRatePercent + (averageCompetencyScore ?? 60)) / 2));
    } else if (creditPassRatePercent >= 50) {
      accreditationStatus = 'provisional';
      readinessAccum += 65;
      recommendations.push(`Department of ${dept.name} (${dept.code}): Increase formative tutorial assessments to raise credit pass rate from ${creditPassRatePercent}% to >=70%.`);
    } else {
      accreditationStatus = 'remediation_required';
      readinessAccum += 40;
      recommendations.push(`Critical remediation required in ${dept.name} (${dept.code}): Credit pass rate is ${creditPassRatePercent}%. Schedule departmental academic review.`);
    }

    if (deptStaff.length === 0 && deptStudents.length > 0) {
      recommendations.push(`Assign at least one Head of Department (HOD) or lecturer to ${dept.name} (${dept.code}) to satisfy accreditation staffing guidelines.`);
    }

    deptMetrics.push({
      departmentId: dept.id,
      departmentName: dept.name,
      departmentCode: dept.code,
      facultyName: dept.faculty_name,
      totalStudents: deptStudents.length,
      totalFacultyStaff: deptStaff.length,
      studentFacultyRatio: ratioText,
      averageCompetencyScore,
      creditPassRatePercent,
      accreditationStatus,
    });
  }

  const overallReadinessScore = departments.length > 0 ? Math.round(readinessAccum / departments.length) : 0;
  const institutionalStatus: UniversityAccreditationReport['institutionalStatus'] =
    overallReadinessScore >= 75
      ? 'accredited_ready'
      : overallReadinessScore >= 55
      ? 'provisional'
      : 'remediation_required';

  if (recommendations.length === 0 && departments.length > 0) {
    recommendations.push('All audited academic departments meet institutional competency and staffing accreditation standards.');
  }

  return {
    universityId: school.id,
    universityName: school.name,
    totalFaculties: faculties.length,
    totalDepartments: departments.length,
    totalUniversityStudents: studentIds.length,
    overallReadinessScore,
    institutionalStatus,
    departments: deptMetrics,
    recommendations,
    generatedAt: deps.now().toISOString(),
  };
}
