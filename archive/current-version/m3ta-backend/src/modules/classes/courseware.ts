import { z } from 'zod';
import { UUID_RE } from '../../platform/crypto.js';
import { isUniqueViolation, type Db } from '../../platform/db.js';
import { conflict, forbidden, notFound } from '../../platform/errors.js';

export const COURSEWARE_RESOURCE_TYPES = [
  'lecture_note',
  'past_exam',
  'research_paper',
  'flashcard_deck',
  'problem_set',
] as const;

export const createCoursewareRepoBody = z.object({
  institutionId: z.string().uuid(),
  departmentId: z.string().uuid().optional(),
  courseCode: z.string().trim().min(2).max(40),
  title: z.string().trim().min(3).max(160),
  description: z.string().trim().max(2000).optional().default(''),
  academicLevel: z.string().trim().min(2).max(20).optional().default('100L'),
  syllabusOutline: z.array(z.string().trim().min(1).max(200)).max(30).optional().default([]),
});
export type CreateCoursewareRepoBody = z.infer<typeof createCoursewareRepoBody>;

export const listCoursewareQuery = z.object({
  institutionId: z.string().uuid().optional(),
  departmentId: z.string().uuid().optional(),
  academicLevel: z.string().max(20).optional(),
  q: z.string().trim().max(80).optional(),
});
export type ListCoursewareQuery = z.infer<typeof listCoursewareQuery>;

export const addCoursewareResourceBody = z.object({
  resourceType: z.enum(COURSEWARE_RESOURCE_TYPES),
  title: z.string().trim().min(3).max(160),
  contentSummary: z.string().trim().max(4000).optional().default(''),
  fileUrl: z.string().trim().max(500).optional().default(''),
  semester: z.enum(['Harmattan', 'Rain', 'First', 'Second', 'Summer']).optional().default('Harmattan'),
  academicYear: z.string().trim().min(4).max(20).optional().default('2025/2026'),
});
export type AddCoursewareResourceBody = z.infer<typeof addCoursewareResourceBody>;

export interface CoursewareRepoRecord {
  readonly id: string;
  readonly institutionId: string;
  readonly departmentId: string | null;
  readonly courseCode: string;
  readonly title: string;
  readonly description: string;
  readonly academicLevel: string;
  readonly authorId: string;
  readonly authorName: string;
  readonly syllabusOutline: readonly string[];
  readonly resourceCount: number;
  readonly createdAt: string;
}

export interface CoursewareResourceRecord {
  readonly id: string;
  readonly repositoryId: string;
  readonly resourceType: (typeof COURSEWARE_RESOURCE_TYPES)[number];
  readonly title: string;
  readonly contentSummary: string;
  readonly fileUrl: string;
  readonly semester: 'Harmattan' | 'Rain' | 'First' | 'Second' | 'Summer';
  readonly academicYear: string;
  readonly downloadsCount: number;
  readonly createdAt: string;
}

export async function createCoursewareRepo(
  db: Db,
  authorId: string,
  authorName: string,
  input: CreateCoursewareRepoBody,
): Promise<CoursewareRepoRecord> {
  try {
    const row = await db.first<{
      id: string;
      institution_id: string;
      department_id: string | null;
      course_code: string;
      title: string;
      description: string;
      academic_level: string;
      author_id: string;
      author_name: string;
      syllabus_outline: string[];
      created_at: Date | string;
    }>(
      `INSERT INTO courseware_repositories (institution_id, department_id, course_code, title, description, academic_level, author_id, author_name, syllabus_outline)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       RETURNING id, institution_id, department_id, course_code, title, description, academic_level, author_id, author_name, syllabus_outline, created_at`,
      [
        input.institutionId,
        input.departmentId ?? null,
        input.courseCode.toUpperCase(),
        input.title,
        input.description ?? '',
        input.academicLevel,
        authorId,
        authorName,
        JSON.stringify(input.syllabusOutline ?? []),
      ],
    );
    if (!row) throw new Error('Failed to create courseware repository.');
    return {
      id: row.id,
      institutionId: row.institution_id,
      departmentId: row.department_id,
      courseCode: row.course_code,
      title: row.title,
      description: row.description,
      academicLevel: row.academic_level,
      authorId: row.author_id,
      authorName: row.author_name,
      syllabusOutline: Array.isArray(row.syllabus_outline) ? row.syllabus_outline : [],
      resourceCount: 0,
      createdAt: new Date(row.created_at).toISOString(),
    };
  } catch (error) {
    if (isUniqueViolation(error)) {
      throw conflict(`Courseware repository for ${input.courseCode} already exists at this institution.`);
    }
    throw error;
  }
}

export async function listCoursewareRepos(
  db: Db,
  query: ListCoursewareQuery,
): Promise<CoursewareRepoRecord[]> {
  const params: unknown[] = [];
  const clauses: string[] = [];

  if (query.institutionId) {
    params.push(query.institutionId);
    clauses.push(`r.institution_id = $${params.length}`);
  }
  if (query.departmentId) {
    params.push(query.departmentId);
    clauses.push(`r.department_id = $${params.length}`);
  }
  if (query.academicLevel) {
    params.push(query.academicLevel);
    clauses.push(`r.academic_level = $${params.length}`);
  }
  if (query.q) {
    params.push(`%${query.q}%`);
    clauses.push(`(r.course_code ILIKE $${params.length} OR r.title ILIKE $${params.length})`);
  }

  const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = await db.query<{
    id: string;
    institution_id: string;
    department_id: string | null;
    course_code: string;
    title: string;
    description: string;
    academic_level: string;
    author_id: string;
    author_name: string;
    syllabus_outline: string[];
    resource_count: number;
    created_at: Date | string;
  }>(
    `SELECT r.id, r.institution_id, r.department_id, r.course_code, r.title, r.description, r.academic_level,
            r.author_id, r.author_name, r.syllabus_outline, r.created_at,
            (SELECT count(*)::int FROM courseware_resources res WHERE res.repository_id = r.id) AS resource_count
       FROM courseware_repositories r
       ${whereSql}
      ORDER BY r.course_code ASC`,
    params,
  );

  return rows.map((row) => ({
    id: row.id,
    institutionId: row.institution_id,
    departmentId: row.department_id,
    courseCode: row.course_code,
    title: row.title,
    description: row.description,
    academicLevel: row.academic_level,
    authorId: row.author_id,
    authorName: row.author_name,
    syllabusOutline: Array.isArray(row.syllabus_outline) ? row.syllabus_outline : [],
    resourceCount: row.resource_count ?? 0,
    createdAt: new Date(row.created_at).toISOString(),
  }));
}

export async function addCoursewareResource(
  db: Db,
  actorId: string,
  repoId: string,
  input: AddCoursewareResourceBody,
): Promise<CoursewareResourceRecord> {
  if (!UUID_RE.test(repoId)) throw notFound('No such courseware repository.');
  const repo = await db.first<{ id: string; author_id: string }>(
    'SELECT id, author_id FROM courseware_repositories WHERE id = $1',
    [repoId],
  );
  if (!repo) throw notFound('No such courseware repository.');
  if (repo.author_id !== actorId) {
    throw forbidden('Only the repository faculty lead can publish resources here.');
  }

  const row = await db.first<{
    id: string;
    repository_id: string;
    resource_type: (typeof COURSEWARE_RESOURCE_TYPES)[number];
    title: string;
    content_summary: string;
    file_url: string;
    semester: 'Harmattan' | 'Rain' | 'First' | 'Second' | 'Summer';
    academic_year: string;
    downloads_count: number;
    created_at: Date | string;
  }>(
    `INSERT INTO courseware_resources (repository_id, resource_type, title, content_summary, file_url, semester, academic_year)
     VALUES ($1, $2, $3, $4, $5, $6, $7)
     RETURNING id, repository_id, resource_type, title, content_summary, file_url, semester, academic_year, downloads_count, created_at`,
    [
      repo.id,
      input.resourceType,
      input.title,
      input.contentSummary ?? '',
      input.fileUrl ?? '',
      input.semester,
      input.academicYear,
    ],
  );
  if (!row) throw new Error('Failed to add courseware resource.');

  return {
    id: row.id,
    repositoryId: row.repository_id,
    resourceType: row.resource_type,
    title: row.title,
    contentSummary: row.content_summary,
    fileUrl: row.file_url,
    semester: row.semester,
    academicYear: row.academic_year,
    downloadsCount: row.downloads_count,
    createdAt: new Date(row.created_at).toISOString(),
  };
}

export async function getCoursewareRepoDetail(
  db: Db,
  repoId: string,
): Promise<{
  repository: CoursewareRepoRecord;
  resources: readonly CoursewareResourceRecord[];
}> {
  if (!UUID_RE.test(repoId)) throw notFound('No such courseware repository.');
  const repoRow = await db.first<{
    id: string;
    institution_id: string;
    department_id: string | null;
    course_code: string;
    title: string;
    description: string;
    academic_level: string;
    author_id: string;
    author_name: string;
    syllabus_outline: string[];
    created_at: Date | string;
  }>(
    `SELECT id, institution_id, department_id, course_code, title, description, academic_level, author_id, author_name, syllabus_outline, created_at
       FROM courseware_repositories WHERE id = $1`,
    [repoId],
  );
  if (!repoRow) throw notFound('No such courseware repository.');

  const resourceRows = await db.query<{
    id: string;
    repository_id: string;
    resource_type: (typeof COURSEWARE_RESOURCE_TYPES)[number];
    title: string;
    content_summary: string;
    file_url: string;
    semester: 'Harmattan' | 'Rain' | 'First' | 'Second' | 'Summer';
    academic_year: string;
    downloads_count: number;
    created_at: Date | string;
  }>(
    `SELECT id, repository_id, resource_type, title, content_summary, file_url, semester, academic_year, downloads_count, created_at
       FROM courseware_resources
      WHERE repository_id = $1
      ORDER BY created_at DESC`,
    [repoId],
  );

  const resources: CoursewareResourceRecord[] = resourceRows.map((row) => ({
    id: row.id,
    repositoryId: row.repository_id,
    resourceType: row.resource_type,
    title: row.title,
    contentSummary: row.content_summary,
    fileUrl: row.file_url,
    semester: row.semester,
    academicYear: row.academic_year,
    downloadsCount: row.downloads_count,
    createdAt: new Date(row.created_at).toISOString(),
  }));

  return {
    repository: {
      id: repoRow.id,
      institutionId: repoRow.institution_id,
      departmentId: repoRow.department_id,
      courseCode: repoRow.course_code,
      title: repoRow.title,
      description: repoRow.description,
      academicLevel: repoRow.academic_level,
      authorId: repoRow.author_id,
      authorName: repoRow.author_name,
      syllabusOutline: Array.isArray(repoRow.syllabus_outline) ? repoRow.syllabus_outline : [],
      resourceCount: resources.length,
      createdAt: new Date(repoRow.created_at).toISOString(),
    },
    resources,
  };
}

export async function recordResourceDownload(
  db: Db,
  resourceId: string,
): Promise<{ resourceId: string; downloadsCount: number; fileUrl: string }> {
  if (!UUID_RE.test(resourceId)) throw notFound('No such courseware resource.');
  const row = await db.first<{ id: string; downloads_count: number; file_url: string }>(
    `UPDATE courseware_resources
        SET downloads_count = downloads_count + 1
      WHERE id = $1
      RETURNING id, downloads_count, file_url`,
    [resourceId],
  );
  if (!row) throw notFound('No such courseware resource.');
  return {
    resourceId: row.id,
    downloadsCount: row.downloads_count,
    fileUrl: row.file_url,
  };
}
