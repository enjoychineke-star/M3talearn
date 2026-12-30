import { levelOfTopicId, type Level } from '../../platform/levels.js';
import type { QuizHistory } from './service.js';

type Topic = QuizHistory['topics'][number];

/** Up to this many topics there is nothing to choose between. */
export const SHORT_LIST = 60;
const PER_SUBJECT = 4;

/** The subjects to begin with when nothing else tells them apart. The rest follow, A to Z. */
const FIRST = ['Mathematics', 'English Language', 'Basic Science', 'Social Studies', 'Business Studies', 'Biology', 'Economics', 'Chemistry', 'Physics', 'Government', 'Literature in English'];
const place = (subject: string): number => (FIRST.includes(subject) ? FIRST.indexOf(subject) : FIRST.length);
export const byImportance = (a: string, b: string): number => place(a) - place(b) || a.localeCompare(b);

/**
 * What to work on next, when a student has hundreds of topics: in each subject the topics they are weakest at, then the
 * next new ones of their own class in teaching order, then those of earlier classes. One topic from each subject in
 * turn, starting with Mathematics and English, so any few from the top touch different subjects. A short list is returned as it is.
 */
export function studyTopics(h: Pick<QuizHistory, 'topics' | 'answers'>, level: Level | null): readonly Topic[] {
  if (h.topics.length <= SHORT_LIST) return h.topics;
  const accuracy = (t: Topic): number | null => {
    const a = h.answers[t.id];
    return a && a.total > 0 ? a.correct / a.total : null;
  };
  const bySubject = new Map<string, Topic[]>();
  for (const t of h.topics) bySubject.set(t.subject, [...(bySubject.get(t.subject) ?? []), t]);
  const picked = [...bySubject].sort(([a], [b]) => byImportance(a, b)).map(([, topics]) => {
    const weak = topics.filter((t) => (accuracy(t) ?? 1) < 0.7).sort((a, b) => (accuracy(a) ?? 0) - (accuracy(b) ?? 0)).slice(0, PER_SUBJECT / 2);
    const fresh = topics.filter((t) => accuracy(t) === null);
    const own = fresh.filter((t) => levelOfTopicId(t.id) === level);
    const rest = topics.filter((t) => !weak.includes(t) && !fresh.includes(t));
    return [...new Set([...weak, ...own, ...fresh, ...rest])].slice(0, PER_SUBJECT);
  });
  return Array.from({ length: PER_SUBJECT }, (_, i) => picked.flatMap((p) => p[i] ?? [])).flat();
}
