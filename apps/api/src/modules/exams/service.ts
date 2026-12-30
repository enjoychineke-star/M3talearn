import { randomInt } from 'node:crypto';
import { z } from 'zod';
import type { Db } from '../../platform/db.js';
import { isUniqueViolation } from '../../platform/db.js';
import { conflict, forbidden, notFound, rateLimited, validation } from '../../platform/errors.js';
import type { Level } from '../../platform/levels.js';
import type { RateLimiter } from '../../platform/rate-limit.js';
import type { CurriculumApi } from '../curriculum/index.js';
import type { ExamQuestion, QuizzesApi } from '../quizzes/index.js';
import { gradeOf, type Grade } from './grades.js';

/** The two papers on offer. The full one has the shape of the UTME: 180 questions in two hours, marked out of 400. */
export const PAPERS = {
  full: { english: 60, other: 40, minutes: 120 },
  short: { english: 15, other: 15, minutes: 40 },
} as const;
export type PaperKind = keyof typeof PAPERS | 'waec' | 'path';
/** One subject, as in the WAEC objective paper. */
export const WAEC = { questions: 50, minutes: 60 } as const;
/** The Path Finder: 12 questions from the JSS subjects that lead to each stream. */
export const PATH = {
  minutes: 40,
  parts: [
    { name: 'Science', id: 'science', from: { 'Basic Science': 6, Mathematics: 4, 'Basic Technology': 2 } },
    { name: 'Arts', id: 'arts', from: { 'English Language': 4, 'Social Studies': 3, 'Civic Education': 3, History: 2 } },
    { name: 'Commercial', id: 'commercial', from: { 'Business Studies': 8, Mathematics: 4 } },
  ],
} as const;

const ENGLISH = 'English Language';
const USE_OF_ENGLISH = 'Use of English';
const SENIOR: readonly Level[] = ['ss1', 'ss2', 'ss3'];
const JUNIOR: readonly Level[] = ['jss1', 'jss2', 'jss3'];
/** An answer sent in the last second may take a moment to arrive. */
const GRACE_MS = 5000;

const subjectName = z.string().min(1).max(60);
export const startBody = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum(['full', 'short']), subjects: z.array(subjectName).length(3, 'Choose three subjects to go with Use of English.') }),
  z.object({ kind: z.literal('waec'), subjects: z.array(subjectName).length(1, 'Choose one subject.') }),
  z.object({ kind: z.literal('path') }),
]);
export const answerBody = z.object({ number: z.number().int().min(1).max(180), option: z.number().int().min(0).max(3).nullable() });

interface Section { subject: string; from: number; count: number }
interface Item { id: string; order: number[] }
export type PathScores = Readonly<Record<'science' | 'arts' | 'commercial', number>>;
export interface ExamRecord {
  /** The newest Path Finder: each stream's part out of 100. */
  readonly path: { readonly scores: PathScores; readonly finishedAt: string } | null;
  /** By subject. */
  waec: Record<string, { readonly score: number; readonly grade: Grade; readonly papers: number; readonly finishedAt: string }>;
  readonly jamb: { readonly last: number; readonly best: number } | null;
}
export interface ExamResult {
  readonly total: number;
  readonly outOf: number;
  readonly correct: number;
  readonly answered: number;
  readonly questions: number;
  readonly minutes: number;
  readonly subjects: ReadonlyArray<{ readonly subject: string; readonly score: number; readonly correct: number; readonly count: number }>;
  /** The topics that cost the most marks. */
  readonly revise: ReadonlyArray<{ readonly topic: string; readonly subject: string; readonly wrong: number; readonly count: number }>;
}
interface PaperRow { id: string; kind: PaperKind; sections: Section[]; items: Item[]; answers: Record<string, number>; started_at: Date; ends_at: Date; finished_at: Date | null; result: ExamResult | null }

const ITEM_COLUMNS = 'id, kind, sections, items, answers, started_at, ends_at, finished_at, result';

function shuffledOrder(): number[] {
  const out = [0, 1, 2, 3];
  for (let i = 3; i > 0; i--) {
    const j = randomInt(i + 1);
    [out[i], out[j]] = [out[j] as number, out[i] as number];
  }
  return out;
}

export class ExamService {
  constructor(private readonly d: { db: Db; limiter: RateLimiter; quizzes: Pick<QuizzesApi, 'examQuestions' | 'questionsById'>; curriculum: Pick<CurriculumApi, 'subjects' | 'allNotes'>; now: () => Date }) {}

  /** The subjects to choose three from. Use of English is always on the paper. */
  subjects(): string[] {
    return this.d.curriculum.subjects().filter((s) => s.jamb && s.name !== ENGLISH).map((s) => s.name);
  }

  /** Every subject taught in senior secondary. */
  waecSubjects(): string[] {
    return [...new Set(this.d.curriculum.allNotes().filter((t) => t.level.startsWith('ss')).map((t) => t.subjectName))];
  }

  async overview(userId: string, level: Level | null) {
    await this.closeExpired(userId);
    const papers = await this.d.db.query<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE user_id = $1 ORDER BY started_at DESC LIMIT 60`, [userId]);
    const open = papers.find((p) => !p.finished_at);
    return {
      open: level === 'ss3',
      papers: PAPERS,
      subjects: this.subjects(),
      waec: { ...WAEC, subjects: this.waecSubjects() },
      path: { open: level === 'jss3', questions: this.pathSize(), minutes: PATH.minutes },
      current: open ? { id: open.id, kind: open.kind, secondsLeft: this.secondsLeft(open), subjects: open.sections.map((s) => s.subject) } : null,
      history: papers.flatMap((p) => (p.result && p.finished_at ? [{ id: p.id, kind: p.kind, finishedAt: p.finished_at.toISOString(), total: p.result.total, outOf: p.result.outOf, subjects: p.sections.map((s) => s.subject), ...this.graded(p.kind, p.result) }] : [])),
    };
  }

  async start(userId: string, level: Level | null, body: z.infer<typeof startBody>) {
    const { parts, minutes } = this.plan(level, body);
    await this.closeExpired(userId);
    if (await this.open(userId)) throw conflict('You already have a paper open. Finish it first.');
    const gate = await this.d.limiter.hit(`exams:start:${userId}`, 12, 86_400);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);

    const sections: Section[] = [];
    const items: Item[] = [];
    for (const part of parts) {
      const from = items.length;
      for (const [subject, count] of Object.entries(part.from)) {
        const questions = await this.d.quizzes.examQuestions(userId, subject, body.kind === 'path' ? JUNIOR : SENIOR, count);
        if (questions.length < count) throw conflict(`There are not enough questions in ${subject} for this paper yet.`);
        items.push(...questions.map((q) => ({ id: q.id, order: shuffledOrder() })));
      }
      sections.push({ subject: part.name, from, count: items.length - from });
    }
    const now = this.d.now();
    try {
      await this.d.db.query(
        'INSERT INTO exam_papers (user_id, kind, sections, items, started_at, ends_at) VALUES ($1, $2, $3, $4, $5, $6)',
        [userId, body.kind, JSON.stringify(sections), JSON.stringify(items), now, new Date(now.getTime() + minutes * 60_000)],
      );
    } catch (error) {
      if (isUniqueViolation(error, 'exam_papers_one_open')) throw conflict('You already have a paper open. Finish it first.');
      throw error;
    }
    return this.current(userId);
  }

  /** The open paper as the student sees it, with nothing that gives an answer away. Null when there is none. */
  async current(userId: string) {
    await this.closeExpired(userId);
    const paper = await this.open(userId);
    if (!paper) return null;
    const questions = await this.d.quizzes.questionsById(paper.items.map((i) => i.id));
    return {
      id: paper.id,
      kind: paper.kind,
      secondsLeft: this.secondsLeft(paper),
      sections: paper.sections,
      questions: paper.items.map((item, i) => {
        const q = this.find(questions, item.id);
        return { number: i + 1, prompt: q.prompt, options: item.order.map((o) => q.options[o] ?? ''), chosen: paper.answers[String(i + 1)] ?? null };
      }),
    };
  }

  async answer(userId: string, paperId: string, body: z.infer<typeof answerBody>): Promise<void> {
    const gate = await this.d.limiter.hit(`exams:answer:${userId}`, 240, 60);
    if (!gate.allowed) throw rateLimited(gate.retryAfterSec);
    const late = new Date(this.d.now().getTime() - GRACE_MS);
    const saved = await this.d.db.first<{ id: string }>(
      `UPDATE exam_papers SET answers = CASE WHEN $4::int IS NULL THEN answers - $3::text ELSE answers || jsonb_build_object($3::text, $4::int) END
        WHERE id = $1 AND user_id = $2 AND finished_at IS NULL AND ends_at > $5 AND jsonb_array_length(items) >= $3::text::int RETURNING id`,
      [paperId, userId, String(body.number), body.option, late],
    );
    if (saved) return;
    await this.closeExpired(userId);
    throw conflict('That paper is closed. Your time is up, or you have already finished it.');
  }

  async finish(userId: string, paperId: string) {
    const paper = await this.d.db.first<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE id = $1 AND user_id = $2`, [paperId, userId]);
    if (!paper) throw notFound('No such paper.');
    if (!paper.finished_at) await this.close(paper);
    return this.review(userId, paperId);
  }

  /** A finished paper with every answer and its explanation. */
  async review(userId: string, paperId: string) {
    await this.closeExpired(userId);
    const paper = await this.d.db.first<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE id = $1 AND user_id = $2`, [paperId, userId]);
    if (!paper?.result || !paper.finished_at) throw notFound('No such finished paper.');
    const questions = await this.d.quizzes.questionsById(paper.items.map((i) => i.id));
    return {
      id: paper.id,
      kind: paper.kind,
      finishedAt: paper.finished_at.toISOString(),
      result: paper.result,
      ...this.graded(paper.kind, paper.result),
      sections: paper.sections,
      questions: paper.items.map((item, i) => {
        const q = this.find(questions, item.id);
        return { number: i + 1, topic: q.topic, prompt: q.prompt, options: item.order.map((o) => q.options[o] ?? ''), chosen: paper.answers[String(i + 1)] ?? null, correct: item.order.indexOf(0), explanation: q.explanation };
      }),
    };
  }

  /** What finished papers say, for other modules. A paper that was mostly left blank says nothing, so it is not counted. */
  async record(userId: string): Promise<ExamRecord> {
    await this.closeExpired(userId);
    const papers = (await this.d.db.query<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE user_id = $1 AND finished_at IS NOT NULL ORDER BY started_at DESC LIMIT 200`, [userId]))
      .flatMap((p) => (p.result && p.finished_at && p.result.answered * 2 >= p.result.questions ? [{ kind: p.kind, result: p.result, at: p.finished_at.toISOString() }] : []));
    const path = papers.find((p) => p.kind === 'path');
    const waec: ExamRecord['waec'] = {};
    for (const p of papers.filter((x) => x.kind === 'waec')) {
      const s = p.result.subjects[0];
      if (!s) continue;
      const known = waec[s.subject];
      // Newest first: the newest paper gives the grade, the older ones only count.
      waec[s.subject] = known ? { ...known, papers: known.papers + 1 } : { score: s.score, grade: gradeOf(s.score), papers: 1, finishedAt: p.at };
    }
    const jamb = papers.filter((p) => p.kind === 'full' || p.kind === 'short');
    return {
      path: path ? { scores: Object.fromEntries(PATH.parts.map((part) => [part.id, path.result.subjects.find((s) => s.subject === part.name)?.score ?? 0])) as PathScores, finishedAt: path.at } : null,
      waec,
      jamb: jamb[0] ? { last: jamb[0].result.total, best: Math.max(...jamb.map((p) => p.result.total)) } : null,
    };
  }

  /* ------------------------------------------------------------------ internals */

  private pathSize(): number {
    return PATH.parts.reduce((sum, p) => sum + Object.values(p.from).reduce((a, b) => a + b, 0), 0);
  }

  private graded(kind: PaperKind, result: ExamResult): { grade?: Grade } {
    return kind === 'waec' ? { grade: gradeOf(result.total) } : {};
  }

  /** Who may take which paper, and what is on it: each part with how many questions from which subject. */
  private plan(level: Level | null, body: z.infer<typeof startBody>): { minutes: number; parts: ReadonlyArray<{ name: string; from: Readonly<Record<string, number>> }> } {
    if (body.kind === 'path') {
      if (level !== 'jss3') throw forbidden('The Path Finder opens in JSS 3.');
      return PATH;
    }
    if (level !== 'ss3') throw forbidden(body.kind === 'waec' ? 'WAEC practice opens in SS 3.' : 'JAMB practice opens in SS 3.');
    if (body.kind === 'waec') {
      const [subject = ''] = body.subjects;
      if (!this.waecSubjects().includes(subject)) throw validation('Choose a subject from the list.', { subjects: 'Choose a subject from the list.' });
      return { minutes: WAEC.minutes, parts: [{ name: subject, from: { [subject]: WAEC.questions } }] };
    }
    const allowed = new Set(this.subjects());
    if (new Set(body.subjects).size !== 3 || body.subjects.some((s) => !allowed.has(s))) throw validation('Choose three different subjects from the list.', { subjects: 'Choose three different subjects.' });
    const shape = PAPERS[body.kind];
    return { minutes: shape.minutes, parts: [{ name: USE_OF_ENGLISH, from: { [ENGLISH]: shape.english } }, ...body.subjects.map((s) => ({ name: s, from: { [s]: shape.other } }))] };
  }

  private find(questions: readonly ExamQuestion[], id: string): ExamQuestion {
    const q = questions.find((x) => x.id === id);
    if (!q) throw new Error(`question ${id} is gone`);
    return q;
  }

  private secondsLeft(paper: PaperRow): number {
    return Math.max(0, Math.round((paper.ends_at.getTime() - this.d.now().getTime()) / 1000));
  }

  private open(userId: string): Promise<PaperRow | undefined> {
    return this.d.db.first<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE user_id = $1 AND finished_at IS NULL`, [userId]);
  }

  /** Time is kept by the server: a paper whose time has passed is marked the next time anybody looks. */
  private async closeExpired(userId: string): Promise<void> {
    const paper = await this.open(userId);
    if (paper && paper.ends_at.getTime() + GRACE_MS <= this.d.now().getTime()) await this.close(paper);
  }

  private async close(paper: PaperRow): Promise<void> {
    await this.d.db.tx(async (tx) => {
      // Read again under a lock, so that an answer saved a moment ago counts and nobody marks it twice.
      const p = await tx.first<PaperRow>(`SELECT ${ITEM_COLUMNS} FROM exam_papers WHERE id = $1 AND finished_at IS NULL FOR UPDATE`, [paper.id]);
      if (!p) return;
      const questions = await this.d.quizzes.questionsById(p.items.map((i) => i.id));
      const right = p.items.map((item, i) => { const c = p.answers[String(i + 1)]; return c !== undefined && item.order[c] === 0; });
      const subjects = p.sections.map((s) => {
        const correct = right.slice(s.from, s.from + s.count).filter(Boolean).length;
        return { subject: s.subject, score: Math.round((correct / s.count) * 100), correct, count: s.count };
      });
      const topics = new Map<string, { topic: string; subject: string; wrong: number; count: number }>();
      p.items.forEach((item, i) => {
        const topic = this.find(questions, item.id).topic;
        const subject = p.sections.find((s) => i >= s.from && i < s.from + s.count)?.subject ?? '';
        const t = topics.get(`${subject}/${topic}`) ?? { topic, subject, wrong: 0, count: 0 };
        topics.set(`${subject}/${topic}`, { ...t, wrong: t.wrong + (right[i] ? 0 : 1), count: t.count + 1 });
      });
      const end = new Date(Math.min(this.d.now().getTime(), p.ends_at.getTime()));
      const result: ExamResult = {
        total: subjects.reduce((sum, s) => sum + s.score, 0),
        outOf: subjects.length * 100,
        correct: right.filter(Boolean).length,
        answered: Object.keys(p.answers).length,
        questions: p.items.length,
        minutes: Math.max(1, Math.round((end.getTime() - p.started_at.getTime()) / 60_000)),
        subjects,
        revise: [...topics.values()].filter((t) => t.wrong > 0).sort((a, b) => b.wrong - a.wrong || b.wrong / b.count - a.wrong / a.count).slice(0, 6),
      };
      await tx.query('UPDATE exam_papers SET finished_at = $2, result = $3 WHERE id = $1', [p.id, end, JSON.stringify(result)]);
    });
  }
}
