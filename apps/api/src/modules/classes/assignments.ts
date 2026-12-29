import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { conflict, notFound, rateLimited, validation } from '../../platform/errors.js';
import { LEVEL_NAMES } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { AuthApi } from '../auth/index.js';
import type { FinishedQuiz, QuizzesApi } from '../quizzes/index.js';
import { ALL_SUBJECTS } from './service.js';

const DAY_MS = 86_400_000;
const MAX_PER_CLASS = 200;
const MAX_DAYS_AHEAD = 365;
/** How long a finished or missed assignment stays on a student's list. */
const SHOWN_AFTER_DUE_DAYS = 30;

const dueAt = z.string().datetime({ offset: true, message: 'Choose a due date.' });
export const assignBody = z.object({
  topicId: z.string().min(1, 'Choose a topic.').max(120),
  dueAt,
  note: z.string().trim().max(300, 'Keep the note under 300 characters.').default(''),
});
export const dueBody = z.object({ dueAt });

/** todo: not done, still time. missing: not done, date passed. late: first done after the date. */
export type AssignmentStatus = 'todo' | 'missing' | 'done' | 'late';
export interface Outcome {
  readonly status: AssignmentStatus;
  /**
   * Best score since it was set, or null before the first finished quiz. In right answers, as the student saw it:
   * the evaluator's percentage gives harder questions more weight, so it would not match.
   */
  readonly score: { readonly correct: number; readonly total: number } | null;
  /** When it was first done. */
  readonly doneAt: string | null;
}

/** Any quiz on the topic finished since it was set counts, whichever page the student started it from. */
export function outcomeOf(assignment: { due_at: Date; created_at: Date }, quizzes: ReadonlyArray<Pick<FinishedQuiz, 'finishedAt' | 'correct' | 'total'>>, now: Date): Outcome {
  const counted = quizzes.filter((q) => q.finishedAt >= assignment.created_at);
  if (counted.length === 0) return { status: now > assignment.due_at ? 'missing' : 'todo', score: null, doneAt: null };
  const first = counted.reduce((a, b) => (b.finishedAt < a.finishedAt ? b : a)).finishedAt;
  const best = counted.reduce((a, b) => (b.correct / b.total > a.correct / a.total ? b : a));
  return { status: first > assignment.due_at ? 'late' : 'done', score: { correct: best.correct, total: best.total }, doneAt: first.toISOString() };
}

interface Row {
  id: string;
  class_id: string;
  topic_id: string;
  topic: string;
  subject: string;
  note: string;
  due_at: Date;
  created_at: Date;
}
interface Member {
  student_id: string;
  joined_at: Date;
}
type OwnClass = (teacherId: string, classId: string) => Promise<{ id: string; subject: string }>;

const isUuid = (id: string): boolean => z.string().uuid().safeParse(id).success;

export class AssignmentsService {
  constructor(
    private readonly db: Db,
    private readonly limiter: RateLimiter,
    private readonly auth: AuthApi,
    private readonly quizzes: QuizzesApi,
    private readonly ownClass: OwnClass,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /* ------------------------------------------------------------------ teacher */

  /** What this class can be set: topics of its subject with enough questions for a quiz. */
  async choices(teacherId: string, classId: string) {
    const cls = await this.ownClass(teacherId, classId);
    const topics = (await this.quizzes.topics()).filter((t) => cls.subject === ALL_SUBJECTS || t.subject === cls.subject);
    return { topics: topics.map((t) => ({ id: t.id, name: t.name, subject: t.subject, level: t.level ? LEVEL_NAMES[t.level] : null })) };
  }

  async create(teacherId: string, classId: string, input: z.infer<typeof assignBody>) {
    const cls = await this.ownClass(teacherId, classId);
    const due = this.futureDate(input.dueAt);
    const topic = (await this.choices(teacherId, classId)).topics.find((t) => t.id === input.topicId);
    if (!topic) throw validation('Choose a topic from the list.', { topicId: 'Choose a topic from the list.' });
    const gate = await this.limiter.hit(`class:assign:${teacherId}`, 60, 3600);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    return this.db.tx(async (tx) => {
      // Lock the class so that a double press cannot set the same quiz twice.
      await tx.query('SELECT 1 FROM classes WHERE id = $1 FOR UPDATE', [cls.id]);
      const have = await tx.first<{ n: number; open: number }>('SELECT count(*) AS n, count(*) FILTER (WHERE topic_id = $2 AND due_at > $3) AS open FROM class_assignments WHERE class_id = $1', [cls.id, topic.id, this.now()]);
      if (have && have.open > 0) throw conflict(`${topic.name} is already set for this class. Change its due date instead.`);
      if (have && have.n >= MAX_PER_CLASS) throw conflict(`A class can have up to ${MAX_PER_CLASS} assignments. Remove an old one first.`);
      const row = await tx.first<{ id: string }>('INSERT INTO class_assignments (class_id, topic_id, topic, subject, note, due_at) VALUES ($1, $2, $3, $4, $5, $6) RETURNING id', [cls.id, topic.id, topic.name, topic.subject, input.note, due]);
      if (!row) throw new Error('assignment insert failed');
      return { id: row.id };
    });
  }

  async list(teacherId: string, classId: string) {
    const cls = await this.ownClass(teacherId, classId);
    const [rows, members] = await Promise.all([
      this.db.query<Row>('SELECT * FROM class_assignments WHERE class_id = $1 ORDER BY due_at DESC, created_at DESC', [cls.id]),
      this.members(cls.id),
    ]);
    const finished = await this.finished(members.map((m) => m.student_id), rows);
    return {
      assignments: rows.map((a) => {
        const each = this.expected(a, members, finished);
        const done = each.filter((s) => s.outcome.doneAt !== null).length;
        return { id: a.id, topic: a.topic, subject: a.subject, note: a.note, dueAt: a.due_at.toISOString(), open: a.due_at > this.now(), done, students: each.length };
      }),
    };
  }

  async detail(teacherId: string, id: string) {
    const a = await this.own(teacherId, id);
    const members = await this.members(a.class_id);
    const ids = members.map((m) => m.student_id);
    const [finished, names] = await Promise.all([this.finished(ids, [a]), this.auth.userNames(ids)]);
    const order: Record<AssignmentStatus, number> = { missing: 0, todo: 1, late: 2, done: 3 };
    const students = this.expected(a, members, finished)
      .map(({ id: studentId, outcome }) => ({ id: studentId, name: names.get(studentId) ?? 'Former student', ...outcome }))
      .sort((x, y) => order[x.status] - order[y.status] || x.name.localeCompare(y.name));
    return { id: a.id, students };
  }

  async moveDueDate(teacherId: string, id: string, wanted: string): Promise<{ ok: true }> {
    const a = await this.own(teacherId, id);
    await this.db.query('UPDATE class_assignments SET due_at = $2 WHERE id = $1', [a.id, this.futureDate(wanted)]);
    return { ok: true };
  }

  /** Students keep the results of the quizzes they took. */
  async remove(teacherId: string, id: string): Promise<{ ok: true }> {
    const a = await this.own(teacherId, id);
    await this.db.query('DELETE FROM class_assignments WHERE id = $1', [a.id]);
    return { ok: true };
  }

  /* ------------------------------------------------------------------ student */

  /** Everything set for the student's classes: what is left to do first, the most urgent at the top. */
  async studentList(studentId: string) {
    const rows = await this.db.query<Row & { class_name: string; teacher_id: string }>(
      `SELECT a.*, c.name AS class_name, c.teacher_id
         FROM class_members m JOIN classes c ON c.id = m.class_id JOIN class_assignments a ON a.class_id = c.id
        WHERE m.student_id = $1 AND a.due_at > m.joined_at AND a.due_at > $2`,
      [studentId, new Date(this.now().getTime() - SHOWN_AFTER_DUE_DAYS * DAY_MS)],
    );
    const [finished, names, topics] = await Promise.all([this.finished([studentId], rows), this.auth.userNames(rows.map((r) => r.teacher_id)), rows.length > 0 ? this.quizzes.topics() : []]);
    const ready = new Set(topics.map((t) => t.id));
    const all = rows.map((a) => ({
      id: a.id, className: a.class_name, teacherName: names.get(a.teacher_id) ?? 'Your teacher',
      topic: a.topic, subject: a.subject, note: a.note, dueAt: a.due_at.toISOString(),
      /** False when questions were withdrawn and too few are left for a quiz. */
      ready: ready.has(a.topic_id),
      ...outcomeOf(a, finished.filter((q) => q.topicId === a.topic_id), this.now()),
    }));
    const left = all.filter((a) => a.doneAt === null).sort((a, b) => a.dueAt.localeCompare(b.dueAt));
    const done = all.filter((a) => a.doneAt !== null).sort((a, b) => b.dueAt.localeCompare(a.dueAt));
    return { assignments: [...left, ...done] };
  }

  /** Starts the set quiz. The teacher chose it, so it may be outside the topics of the student's own class level. */
  async start(studentId: string, id: string) {
    const a = isUuid(id)
      ? await this.db.first<{ topic_id: string }>('SELECT a.topic_id FROM class_assignments a JOIN class_members m ON m.class_id = a.class_id WHERE a.id = $1 AND m.student_id = $2', [id, studentId])
      : undefined;
    if (!a) throw notFound('That assignment does not exist any more.');
    return this.quizzes.start(studentId, a.topic_id);
  }

  /* ------------------------------------------------------------------ shared */

  private futureDate(iso: string): Date {
    const due = new Date(iso);
    const ahead = due.getTime() - this.now().getTime();
    if (ahead <= 0) throw validation('Choose a due date in the future.', { dueAt: 'Choose a due date in the future.' });
    if (ahead > MAX_DAYS_AHEAD * DAY_MS) throw validation('Choose a due date within a year.', { dueAt: 'Choose a due date within a year.' });
    return due;
  }

  /** Another teacher's assignment looks exactly like one that does not exist. */
  private async own(teacherId: string, id: string): Promise<Row> {
    const row = isUuid(id) ? await this.db.first<Row>('SELECT a.* FROM class_assignments a JOIN classes c ON c.id = a.class_id WHERE a.id = $1 AND c.teacher_id = $2', [id, teacherId]) : undefined;
    if (!row) throw notFound('Assignment not found.');
    return row;
  }

  private members(classId: string): Promise<Member[]> {
    return this.db.query<Member>('SELECT student_id, joined_at FROM class_members WHERE class_id = $1', [classId]);
  }

  private finished(studentIds: readonly string[], rows: readonly Row[]): Promise<FinishedQuiz[]> {
    if (rows.length === 0) return Promise.resolve([]);
    const since = new Date(Math.min(...rows.map((r) => r.created_at.getTime())));
    return this.quizzes.finished(studentIds, [...new Set(rows.map((r) => r.topic_id))], since);
  }

  /** Someone who joined after the due date is not counted, because they were never asked to do it. */
  private expected(a: Row, members: readonly Member[], finished: readonly FinishedQuiz[]): Array<{ id: string; outcome: Outcome }> {
    const byStudent = new Map<string, FinishedQuiz[]>();
    for (const q of finished) if (q.topicId === a.topic_id) byStudent.set(q.userId, [...(byStudent.get(q.userId) ?? []), q]);
    return members
      .filter((m) => m.joined_at < a.due_at)
      .map((m) => ({ id: m.student_id, outcome: outcomeOf(a, byStudent.get(m.student_id) ?? [], this.now()) }));
  }
}
