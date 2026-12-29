import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { isUniqueViolation } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { QuizzesApi } from '../quizzes/index.js';
import { analyseClass, type ClassAnalysis } from './analysis.js';

const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const MAX_CLASSES_PER_TEACHER = 50;
const MAX_STUDENTS_PER_CLASS = 500;
const MAX_JOINED_PER_STUDENT = 20;

/** For form teachers: a class that follows every subject. */
export const ALL_SUBJECTS = 'All subjects';

const noControlChars = (s: string): boolean => !/[\u0000-\u001f\u007f]/.test(s);
export const nameBody = z.object({
  name: z.string().trim().min(2, 'Enter a class name (at least 2 characters).').max(60, 'Keep the class name under 60 characters.').refine(noControlChars, 'No control characters, please.'),
});
export const createBody = nameBody.extend({ subject: z.string().trim().min(1, 'Choose a subject.').max(40) });
export const codeBody = z.object({ code: z.string().min(1).max(40) });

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
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
    private readonly auth: AuthApi,
    private readonly quizzes: QuizzesApi,
    private readonly curriculum: Pick<CurriculumApi, 'list'>,
    private readonly now: () => Date = () => new Date(),
  ) {}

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
    // The subject decides which results the teacher can see, so it must be one that quizzes are filed under.
    if (input.subject !== ALL_SUBJECTS && !(await this.curriculum.list()).subjects.some((s) => s.name === input.subject)) {
      throw validation('Choose a subject from the list.', { subject: 'Choose a subject from the list.' });
    }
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
    // Students agreed to share this subject when they joined, and nothing more.
    const subject = cls.subject === ALL_SUBJECTS ? null : cls.subject;
    const [names, performance, topics] = await Promise.all([this.auth.userNames(ids), this.quizzes.performance(ids, subject), this.quizzes.topicMarks(ids, subject)]);
    const analysis: ClassAnalysis = analyseClass(
      members.map((m) => ({ id: m.student_id, name: names.get(m.student_id) ?? 'Former student', joinedAt: m.joined_at, performance: performance.get(m.student_id), topics: topics.get(m.student_id) ?? [] })),
      this.now(),
    );
    return { id: cls.id, name: cls.name, subject: cls.subject, code: formatCode(cls.code), createdAt: cls.created_at.toISOString(), ...analysis };
  }

  /** The subject cannot change: it is what the students agreed to share. */
  async rename(teacherId: string, classId: string, name: string): Promise<{ id: string; name: string }> {
    const cls = await this.ownClass(teacherId, classId);
    await this.db.query('UPDATE classes SET name = $2 WHERE id = $1', [cls.id, name]);
    return { id: cls.id, name };
  }

  /** Ends the class for everyone. Students keep their accounts and results. */
  async remove(teacherId: string, classId: string): Promise<{ ok: true }> {
    const cls = await this.ownClass(teacherId, classId);
    await this.db.query('DELETE FROM classes WHERE id = $1', [cls.id]);
    return { ok: true };
  }

  async removeStudent(teacherId: string, classId: string, studentId: string): Promise<{ ok: true }> {
    const cls = await this.ownClass(teacherId, classId);
    if (!z.string().uuid().safeParse(studentId).success) throw notFound('That student is not in this class.');
    const gone = await this.db.first('DELETE FROM class_members WHERE class_id = $1 AND student_id = $2 RETURNING 1 AS ok', [cls.id, studentId]);
    if (!gone) throw notFound('That student is not in this class.');
    return { ok: true };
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
}
