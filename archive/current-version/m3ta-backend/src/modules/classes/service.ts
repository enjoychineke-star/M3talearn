import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { isUniqueViolation } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { analyseClass, type ClassAnalysis } from './analysis.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MAX_CLASSES_PER_TEACHER = 50;
const MAX_STUDENTS_PER_CLASS = 500;
const MAX_JOINED_PER_STUDENT = 20;

const noControlChars = (s: string): boolean => !/[\u0000-\u001f\u007f]/.test(s);
export const createBody = z.object({
  name: z.string().trim().min(2, 'Enter a class name (at least 2 characters).').max(60, 'Keep the class name under 60 characters.').refine(noControlChars, 'No control characters, please.'),
  subject: z.string().trim().min(2, 'Enter a subject (at least 2 characters).').max(40, 'Keep the subject under 40 characters.').refine(noControlChars, 'No control characters, please.'),
});
export const codeBody = z.object({ code: z.string().min(1).max(40) });

export const importRosterBody = z.object({
  students: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        email: z.string().trim().email().toLowerCase(),
        grade: z.string().trim().max(40).optional(),
      }),
    )
    .min(1)
    .max(500),
});
export type ImportRosterBody = z.infer<typeof importRosterBody>;

export const importCsvBody = z.object({
  csv: z.string().min(1).max(1_000_000),
});
export type ImportCsvBody = z.infer<typeof importCsvBody>;

export const assignmentBody = z.object({
  topicId: z.string().trim().min(1).max(120),
  title: z.string().trim().min(2).max(120),
  instructions: z.string().trim().max(2000).optional(),
  dueDate: z.string().min(1),
});
export type AssignmentBody = z.infer<typeof assignmentBody>;

/** Parses CSV text format: name,email,grade or email,name */
export function parseRosterCsv(csvText: string): Array<{ name: string; email: string; grade?: string }> {
  const lines = csvText.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);
  if (lines.length === 0) return [];

  const firstLine = lines[0]!.toLowerCase();
  const hasHeader = firstLine.includes('email') || firstLine.includes('name');
  const dataLines = hasHeader ? lines.slice(1) : lines;

  const result: Array<{ name: string; email: string; grade?: string }> = [];
  for (const line of dataLines) {
    const parts = line.split(',').map((p) => p.trim().replace(/^["']|["']$/g, ''));
    if (parts.length < 2) continue;
    let name = '';
    let email = '';
    let grade: string | undefined = undefined;

    if (parts[0]!.includes('@')) {
      email = parts[0]!.toLowerCase();
      name = parts[1] || email.split('@')[0]!;
      grade = parts[2];
    } else {
      name = parts[0]!;
      email = parts[1]!.toLowerCase();
      grade = parts[2];
    }

    if (email && email.includes('@')) {
      result.push({ name: name || 'Student', email, grade });
    }
  }
  return result;
}

/** XXXX-XXXX for display. */
export const formatCode = (compact: string): string => `${compact.slice(0, 4)}-${compact.slice(4)}`;

/** Accepts "k7mq-4xpt", "K7MQ 4XPT" and so on. Returns null when it cannot be a code (so no database lookup is wasted). */
export function normalizeCode(input: string): string | null {
  const compact = input.toUpperCase().replace(/[\s-]/g, '');
  return compact.length === CODE_LENGTH && [...compact].every((ch) => CODE_ALPHABET.includes(ch)) ? compact : null;
}

function newCode(): string {
  let out = '';
  for (let i = 0; i < CODE_LENGTH; i++) out += CODE_ALPHABET.charAt(randomInt(CODE_ALPHABET.length));
  return out;
}

interface ClassRow {
  id: string;
  teacher_id: string;
  name: string;
  subject: string;
  code: string;
  created_at: Date;
}

export class ClassesService {
  private readonly db: Db;
  private readonly limiter: RateLimiter;
  private readonly auth: AuthApi;
  private readonly quizzes: QuizzesApi;
  private readonly now: () => Date;

  constructor(
    db: Db,
    limiter: RateLimiter,
    auth: AuthApi,
    quizzes: QuizzesApi,
    now: () => Date = () => new Date(),
  ) {
    this.db = db;
    this.limiter = limiter;
    this.auth = auth;
    this.quizzes = quizzes;
    this.now = now;
  }

  /* ------------------------------------------------------------------ teacher */

  /** For other modules: how many classes each teacher runs and how many different students are in them. */
  async teacherSummaries(teacherIds: readonly string[]): Promise<Map<string, { classes: number; students: number }>> {
    const ids = [...new Set(teacherIds)].filter((id) => z.string().uuid().safeParse(id).success);
    const out = new Map<string, { classes: number; students: number }>();
    if (ids.length === 0) return out;
    const rows = await this.db.query<{ teacher_id: string; classes: number; students: number }>(
      `SELECT c.teacher_id, count(DISTINCT c.id) AS classes, count(DISTINCT m.student_id) AS students
         FROM classes c LEFT JOIN class_members m ON m.class_id = c.id
        WHERE c.teacher_id = ANY($1::uuid[]) GROUP BY c.teacher_id`,
      [ids],
    );
    for (const r of rows) out.set(r.teacher_id, { classes: r.classes, students: r.students });
    return out;
  }

  async listByTeacherIds(teacherIds: readonly string[]): Promise<Array<{ id: string; teacherId: string; name: string; subject: string; code: string; studentCount: number }>> {
    const ids = [...new Set(teacherIds)].filter((id) => z.string().uuid().safeParse(id).success);
    if (ids.length === 0) return [];
    const rows = await this.db.query<{ id: string; teacher_id: string; name: string; subject: string; code: string; student_count: string | number }>(
      `SELECT c.id, c.teacher_id, c.name, c.subject, c.code,
              count(m.student_id) AS student_count
         FROM classes c
    LEFT JOIN class_members m ON m.class_id = c.id
        WHERE c.teacher_id = ANY($1::uuid[])
     GROUP BY c.id, c.teacher_id, c.name, c.subject, c.code
     ORDER BY c.created_at DESC`,
      [ids],
    );
    return rows.map((r) => ({
      id: r.id,
      teacherId: r.teacher_id,
      name: r.name,
      subject: r.subject,
      code: formatCode(r.code),
      studentCount: Number(r.student_count),
    }));
  }

  async teacherList(teacherId: string) {
    const rows = await this.db.query<{ id: string; name: string; subject: string; student_count: number }>(
      `SELECT c.id, c.name, c.subject, count(m.student_id) AS student_count
         FROM classes c LEFT JOIN class_members m ON m.class_id = c.id
        WHERE c.teacher_id = $1 GROUP BY c.id ORDER BY c.created_at`,
      [teacherId],
    );
    return { classes: rows.map((r) => ({ id: r.id, name: r.name, subject: r.subject, studentCount: r.student_count })) };
  }

  async create(teacherId: string, input: { name: string; subject: string }) {
    const gate = await this.limiter.hit(`class:create:${teacherId}`, 20, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const owned = (await this.db.first<{ n: number }>('SELECT count(*) AS n FROM classes WHERE teacher_id = $1', [teacherId]))?.n ?? 0;
    if (owned >= MAX_CLASSES_PER_TEACHER) throw validation(`You can have up to ${MAX_CLASSES_PER_TEACHER} classes.`);
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = newCode();
      try {
        const row = await this.db.first<ClassRow>('INSERT INTO classes (teacher_id, name, subject, code) VALUES ($1, $2, $3, $4) RETURNING *', [teacherId, input.name, input.subject, code]);
        if (row) return { id: row.id, name: row.name, subject: row.subject, code: formatCode(row.code) };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw new Error('Could not find a free class code');
  }

  /** A class that is not this teacher's looks exactly like a class that does not exist. */
  private async ownClass(teacherId: string, classId: string): Promise<ClassRow> {
    if (!z.string().uuid().safeParse(classId).success) throw notFound('Class not found.');
    const row = await this.db.first<ClassRow>('SELECT * FROM classes WHERE id = $1 AND teacher_id = $2', [classId, teacherId]);
    if (!row) throw notFound('Class not found.');
    return row;
  }

  async detail(teacherId: string, classId: string) {
    const cls = await this.ownClass(teacherId, classId);
    const members = await this.db.query<{ student_id: string; joined_at: Date }>('SELECT student_id, joined_at FROM class_members WHERE class_id = $1', [cls.id]);
    const ids = members.map((m) => m.student_id);
    const [names, performance] = await Promise.all([this.auth.userNames(ids), this.quizzes.performance(ids)]);
    const analysis: ClassAnalysis = analyseClass(
      members.map((m) => ({ id: m.student_id, name: names.get(m.student_id) ?? 'Former student', joinedAt: m.joined_at, performance: performance.get(m.student_id) })),
      this.now(),
    );
    return { id: cls.id, name: cls.name, subject: cls.subject, code: formatCode(cls.code), createdAt: cls.created_at.toISOString(), ...analysis };
  }

  async regenerateCode(teacherId: string, classId: string): Promise<{ code: string }> {
    const cls = await this.ownClass(teacherId, classId);
    for (let attempt = 0; attempt < 6; attempt++) {
      const code = newCode();
      try {
        await this.db.query('UPDATE classes SET code = $2 WHERE id = $1', [cls.id, code]);
        return { code: formatCode(code) };
      } catch (error) {
        if (!isUniqueViolation(error)) throw error;
      }
    }
    throw new Error('Could not find a free class code');
  }

  /* ------------------------------------------------------------------ student */

  async studentList(studentId: string) {
    const rows = await this.db.query<{ id: string; name: string; subject: string; teacher_id: string; joined_at: Date }>(
      `SELECT c.id, c.name, c.subject, c.teacher_id, m.joined_at
         FROM class_members m JOIN classes c ON c.id = m.class_id WHERE m.student_id = $1 ORDER BY m.joined_at DESC`,
      [studentId],
    );
    const names = await this.auth.userNames(rows.map((r) => r.teacher_id));
    return { classes: rows.map((r) => ({ id: r.id, name: r.name, subject: r.subject, teacherName: names.get(r.teacher_id) ?? 'Your teacher', joinedAt: r.joined_at.toISOString() })) };
  }

  /** Looks a code up. Wrong guesses are counted per account and per address; the same 404 answers every bad code. */
  private async findByCode(studentId: string, ip: string, raw: string): Promise<ClassRow> {
    const userKey = `join-miss:user:${studentId}`;
    const ipKey = `join-miss:ip:${ip}`;
    const userGate = await this.limiter.check(userKey, 5, 60);
    if (!userGate.allowed) throw rateLimited(userGate.retryAfterSec);
    const ipGate = await this.limiter.check(ipKey, 20, 600);
    if (!ipGate.allowed) throw rateLimited(ipGate.retryAfterSec);

    const code = normalizeCode(raw);
    const row = code ? await this.db.first<ClassRow>('SELECT * FROM classes WHERE code = $1', [code]) : undefined;
    if (!row) {
      await this.limiter.record(userKey);
      await this.limiter.record(ipKey);
      throw notFound('No class has that code.');
    }
    return row;
  }

  async preview(studentId: string, ip: string, rawCode: string) {
    const cls = await this.findByCode(studentId, ip, rawCode);
    const [names, count] = await Promise.all([this.auth.userNames([cls.teacher_id]), this.db.first<{ n: number }>('SELECT count(*) AS n FROM class_members WHERE class_id = $1', [cls.id])]);
    return { name: cls.name, subject: cls.subject, teacherName: names.get(cls.teacher_id) ?? 'Your teacher', studentCount: count?.n ?? 0 };
  }

  async join(studentId: string, ip: string, rawCode: string) {
    const cls = await this.findByCode(studentId, ip, rawCode);
    const joinedAt = await this.db.tx(async (tx) => {
      // Lock the class row so the size limit holds when several students join at the same moment.
      await tx.query('SELECT 1 FROM classes WHERE id = $1 FOR UPDATE', [cls.id]);
      const size = (await tx.first<{ n: number }>('SELECT count(*) AS n FROM class_members WHERE class_id = $1', [cls.id]))?.n ?? 0;
      const mine = (await tx.first<{ n: number }>('SELECT count(*) AS n FROM class_members WHERE student_id = $1', [studentId]))?.n ?? 0;
      const inserted = await tx.first<{ joined_at: Date }>('INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING RETURNING joined_at', [cls.id, studentId]);
      if (!inserted) throw conflict('You are already in this class.');
      if (size >= MAX_STUDENTS_PER_CLASS) throw conflict('This class is full.');
      if (mine >= MAX_JOINED_PER_STUDENT) throw conflict(`You can be in up to ${MAX_JOINED_PER_STUDENT} classes. Leave one first.`);
      return inserted.joined_at;
    });
    const names = await this.auth.userNames([cls.teacher_id]);
    return { id: cls.id, name: cls.name, subject: cls.subject, teacherName: names.get(cls.teacher_id) ?? 'Your teacher', joinedAt: joinedAt.toISOString() };
  }

  async leave(studentId: string, classId: string): Promise<{ ok: true }> {
    if (!z.string().uuid().safeParse(classId).success) throw notFound('Class not found.');
    const left = await this.db.first('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2 RETURNING 1 AS ok', [classId, studentId]);
    if (!left) throw notFound('Class not found.');
    return { ok: true };
  }

  /* ------------------------------------------------------------------ bulk roster & assignments */

  async importRoster(teacherId: string, classId: string, students: Array<{ name: string; email: string; grade?: string }>) {
    await this.ownClass(teacherId, classId);
    let importedCount = 0;
    let existingCount = 0;
    const studentIds: string[] = [];

    for (const student of students) {
      let user = await this.auth.findByEmail(student.email);
      if (!user) {
        user = await this.auth.createUser({
          email: student.email,
          name: student.name,
          role: 'student',
          password: 'TempPassword123!',
        });
        importedCount++;
      } else {
        existingCount++;
      }

      studentIds.push(user.id);
      await this.db.query(
        'INSERT INTO class_members (class_id, student_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
        [classId, user.id],
      );
    }

    const total = (await this.db.first<{ n: number }>('SELECT count(*) AS n FROM class_members WHERE class_id = $1', [classId]))?.n ?? 0;
    return {
      importedCount,
      existingCount,
      totalStudentsInClass: total,
      studentIds,
    };
  }

  async createAssignment(teacherId: string, classId: string, input: AssignmentBody) {
    await this.ownClass(teacherId, classId);
    const dueDate = new Date(input.dueDate);
    const row = await this.db.first<{
      id: string;
      class_id: string;
      teacher_id: string;
      topic_id: string;
      title: string;
      instructions: string | null;
      due_date: Date;
      created_at: Date;
    }>(
      `INSERT INTO class_assignments (class_id, teacher_id, topic_id, title, instructions, due_date)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING *`,
      [classId, teacherId, input.topicId, input.title, input.instructions ?? null, dueDate],
    );
    if (!row) throw new Error('Failed to create assignment');
    return {
      id: row.id,
      classId: row.class_id,
      teacherId: row.teacher_id,
      topicId: row.topic_id,
      title: row.title,
      instructions: row.instructions,
      dueDate: row.due_date.toISOString(),
      createdAt: row.created_at.toISOString(),
    };
  }

  async listClassAssignments(teacherId: string, classId: string) {
    await this.ownClass(teacherId, classId);
    const rows = await this.db.query<{
      id: string;
      class_id: string;
      teacher_id: string;
      topic_id: string;
      title: string;
      instructions: string | null;
      due_date: Date;
      created_at: Date;
    }>(
      'SELECT * FROM class_assignments WHERE class_id = $1 ORDER BY due_date ASC',
      [classId],
    );
    return {
      assignments: rows.map((r) => ({
        id: r.id,
        classId: r.class_id,
        teacherId: r.teacher_id,
        topicId: r.topic_id,
        title: r.title,
        instructions: r.instructions,
        dueDate: r.due_date.toISOString(),
        createdAt: r.created_at.toISOString(),
      })),
    };
  }

  async listStudentAssignments(studentId: string) {
    const rows = await this.db.query<{
      id: string;
      class_id: string;
      teacher_id: string;
      topic_id: string;
      title: string;
      instructions: string | null;
      due_date: Date;
      created_at: Date;
      class_name: string;
      class_subject: string;
    }>(
      `SELECT a.*, c.name AS class_name, c.subject AS class_subject
         FROM class_assignments a
         JOIN classes c ON c.id = a.class_id
         JOIN class_members m ON m.class_id = c.id
        WHERE m.student_id = $1
        ORDER BY a.due_date ASC`,
      [studentId],
    );
    return {
      assignments: rows.map((r) => ({
        id: r.id,
        classId: r.class_id,
        className: r.class_name,
        subject: r.class_subject,
        topicId: r.topic_id,
        title: r.title,
        instructions: r.instructions,
        dueDate: r.due_date.toISOString(),
        createdAt: r.created_at.toISOString(),
      })),
    };
  }
}
