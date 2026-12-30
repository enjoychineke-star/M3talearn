import type { Track } from '../curriculum/index.js';
import type { PathScores } from '../exams/index.js';
import { COURSES, STREAMS, type Course } from './data.js';
import { bestSubjects, type Scores } from './engine.js';

/**
 * Puts a JSS student's marks next to their dream and says, in plain words, whether the two point the same way.
 * It never tells a student to give up a dream: when they differ it says what to raise, and what is close to the dream.
 */

/** Which JSS subjects each senior subject grows from. */
const ROOTS: Readonly<Record<string, readonly string[]>> = {
  Mathematics: ['Mathematics'], Physics: ['Basic Science', 'Mathematics', 'Basic Technology'], Chemistry: ['Basic Science'], Biology: ['Basic Science'],
  Economics: ['Business Studies', 'Mathematics'], Commerce: ['Business Studies'], 'Financial Accounting': ['Business Studies', 'Mathematics'],
  Government: ['Civic Education', 'Social Studies'], 'Literature in English': ['English Language'], Geography: ['Social Studies'], History: ['History'],
  'Christian Religious Studies': ['Christian Religious Studies'], 'Islamic Religious Studies': ['Islamic Religious Studies'],
  'Agricultural Science': ['Agricultural Science'], 'Computer Studies': ['Computer Studies'],
};
/** The mark to aim for in a subject that a dream depends on. */
export const AIM = 60;
/** Streams this close in marks are as good as equal. */
const CLOSE = 8;

export type Taking = (track: Track) => readonly string[];

/** How much of what a course needs a stream teaches, from 0 to 1. */
export function covers(course: Course, taught: readonly string[]): number {
  const has = (s: string): boolean => taught.includes(s);
  const extra = course.choose ? Math.min(course.choose.count, course.choose.from.filter((s) => has(s) && !course.needs.includes(s)).length) : 0;
  return (course.needs.filter(has).length + extra) / (course.needs.length + (course.choose?.count ?? 0));
}

/** The streams that teach everything the course needs. */
export const streamsFor = (course: Course, taking: Taking): Track[] => STREAMS.filter((s) => covers(course, taking(s.id)) === 1).map((s) => s.id);

export interface Foundation { readonly subject: string; readonly score: number | null; readonly leadsTo: readonly string[] }
/** The JSS subjects to be strong in now for a course later, weakest known first. */
export function foundation(course: Course, scores: Scores): Foundation[] {
  const later = new Map<string, Set<string>>([['English Language', new Set(['English Language'])]]);
  for (const senior of bestSubjects(course, scores, null)) for (const root of ROOTS[senior] ?? []) later.set(root, (later.get(root) ?? new Set()).add(senior));
  return [...later].map(([subject, leadsTo]) => ({ subject, score: scores[subject] ?? null, leadsTo: [...leadsTo] })).sort((a, b) => (a.score ?? 101) - (b.score ?? 101));
}

export interface Advice {
  /** `start`: too little is known. `agree`: marks and dream point the same way. `differ`: they do not. `marks`: no dream chosen. */
  readonly state: 'start' | 'agree' | 'differ' | 'marks';
  readonly title: string;
  readonly text: string;
  readonly steps: readonly string[];
  /** Courses near the dream that the student's strongest stream leads to. Only when they differ. */
  readonly near: readonly string[];
}

const nameOf = (id: Track | undefined): string => STREAMS.find((s) => s.id === id)?.name ?? '';
const either = (names: readonly string[]): string => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} or ${names[names.length - 1]}`);

/** Marks alone, without likes or dreams: the quizzes in a stream's subjects and its part of the Path Finder. */
export function marksIn(track: Track, scores: Scores, test: PathScores | null): number | null {
  const known = (STREAMS.find((s) => s.id === track)?.signs ?? []).flatMap((s) => scores[s] ?? []);
  const parts = [...(known.length > 0 ? [known.reduce((a, b) => a + b, 0) / known.length] : []), ...(test ? [test[track]] : [])];
  return parts.length === 0 ? null : parts.reduce((a, b) => a + b, 0) / parts.length;
}

/** `testOpen`: whether this class can take the Path Finder. */
export function advise(input: { dream: Course | null; scores: Scores; test: PathScores | null; taking: Taking; testOpen: boolean }): Advice {
  const { dream, scores, test, taking, testOpen } = input;
  const marks = STREAMS.flatMap((s) => { const m = marksIn(s.id, scores, test); return m === null ? [] : [{ id: s.id, m }]; }).sort((a, b) => b.m - a.m);
  const [top, second] = marks;
  // Without the Path Finder, a fair comparison needs marks in all three directions.
  if (!top || (!test && marks.length < 3)) {
    return {
      state: 'start', title: 'Let’s find your path', near: [],
      text: dream ? `${dream.name} is a great dream. It needs ${either(streamsFor(dream, taking).map(nameOf)) || 'a mix of subjects'}. Now see how your marks compare.` : 'Your marks, what you enjoy and your dream each tell part of the story. Fill in all three.',
      steps: [...(testOpen ? ['Take the Path Finder. It has questions from all three streams.'] : ['Take quizzes in Basic Science, Social Studies and Business Studies, to try all three directions.']), ...(dream ? [] : ['Choose your dream below.']), 'Say what you enjoy.'],
    };
  }
  const best = nameOf(top.id);
  if (!dream) {
    const close = second && top.m - second.m < CLOSE;
    return {
      state: 'marks', near: [], title: close ? `${best} and ${nameOf(second.id)} are close` : `Your marks are strongest in ${best}`,
      text: close ? 'Your marks are nearly the same in both, so let what you enjoy and your dream decide.' : 'Marks are only part of the choice. Your dream matters too.',
      steps: ['Choose your dream below, to see if it needs the same stream.'],
    };
  }
  const wanted = streamsFor(dream, taking);
  const weak = foundation(dream, scores).filter((f) => f.score !== null && f.score < AIM);
  const raise = weak.slice(0, 3).map((f) => `Raise ${f.subject} from ${String(f.score)}% to at least ${AIM}%.`);
  const untested = foundation(dream, scores).filter((f) => f.score === null).slice(0, 2).map((f) => f.subject);
  const quiz = untested.length > 0 ? [`Take a quiz in ${untested.join(' and ')}, so we know where you stand.`] : [];
  const reach = marks.filter((x) => wanted.includes(x.id));
  if (wanted.length === 0 || reach.some((x) => top.m - x.m < CLOSE)) {
    const at = reach[0] ?? top;
    const stream = nameOf(at.id);
    const strong = at.m >= AIM;
    return { state: 'agree', near: [], title: strong ? `${stream} fits your dream and your marks` : `${stream} fits your dream`, text: `${dream.name} needs ${either(wanted.map(nameOf)) || 'a mix of subjects'}, and ${strong ? 'you are already strong there. Keep going.' : 'that is where your marks point too. They need to rise before senior secondary.'}`, steps: raise.length + quiz.length > 0 ? [...raise, ...quiz] : ['Keep your marks up, and talk about it with a parent or teacher.'] };
  }
  const near = COURSES.filter((c) => c.id !== dream.id && covers(c, taking(top.id)) === 1 && c.interests.some((i) => dream.interests.includes(i)))
    .sort((a, b) => b.interests.filter((i) => dream.interests.includes(i)).length - a.interests.filter((i) => dream.interests.includes(i)).length).slice(0, 3).map((c) => c.name);
  return {
    state: 'differ', near, title: 'Your dream and your marks point different ways',
    text: `${dream.name} needs ${either(wanted.map(nameOf))}, but today your marks are strongest in ${best}. That is not a “no”. It shows what to work on before you choose.`,
    steps: [...raise, ...quiz, ...(raise.length + quiz.length === 0 ? [`Practise more ${nameOf(wanted[0])} questions${testOpen ? ', then take the Path Finder again' : ''}.`] : []), 'Talk it over with a parent, teacher or counsellor.'],
  };
}
