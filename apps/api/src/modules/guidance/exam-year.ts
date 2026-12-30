import { isCredit, type ExamRecord, type Grade } from '../exams/index.js';
import type { Course } from './data.js';
import { bestSubjects, type Scores } from './engine.js';

/** The SS 3 page: a grade for each subject so far, the credits a course usually asks for, and what to practise next. */
const ALWAYS = ['English Language', 'Mathematics'];
export const CREDITS = 5;

export interface SubjectGrade { readonly subject: string; readonly grade: Grade | null; readonly score: number | null; readonly papers: number; readonly quiz: number | null }
export interface CourseCheck { readonly id: string; readonly name: string; readonly subjects: ReadonlyArray<{ readonly subject: string; readonly grade: Grade | null; readonly credit: boolean }>; readonly ready: boolean }

export function examYear(input: { subjects: readonly string[]; record: ExamRecord; scores: Scores; courses: readonly Course[] }) {
  const { record, scores, courses } = input;
  const gradeIn = (subject: string): Grade | null => record.waec[subject]?.grade ?? null;
  const subjects: SubjectGrade[] = input.subjects.map((subject) => {
    const w = record.waec[subject];
    return { subject, grade: w?.grade ?? null, score: w?.score ?? null, papers: w?.papers ?? 0, quiz: scores[subject] ?? null };
  });
  const credits = Object.values(record.waec).filter((w) => isCredit(w.grade)).length;
  const checks: CourseCheck[] = courses.map((c) => {
    const needed = [...new Set([...ALWAYS, ...bestSubjects(c, scores, new Set(input.subjects))])].map((subject) => {
      const grade = gradeIn(subject);
      return { subject, grade, credit: grade !== null && isCredit(grade) };
    });
    return { id: c.id, name: c.name, subjects: needed, ready: credits >= CREDITS && needed.every((s) => s.credit) };
  });
  // What matters first: subjects a chosen course needs, then English and Mathematics, then the rest. Within each: never tried, then the lowest mark.
  const wanted = new Set(checks.flatMap((c) => c.subjects.map((s) => s.subject)));
  const rank = (s: SubjectGrade): number => (s.score !== null && s.score >= 75 ? 300 : 0) + (wanted.has(s.subject) || ALWAYS.includes(s.subject) ? 0 : 150) + (s.score ?? -1);
  const next = [...subjects].sort((a, b) => rank(a) - rank(b)).slice(0, 3).map((s) => s.subject);
  return { subjects, credits, creditsNeeded: CREDITS, courses: checks, next, jamb: record.jamb };
}
