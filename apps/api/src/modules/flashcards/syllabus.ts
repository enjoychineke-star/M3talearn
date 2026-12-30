import type { TopicNotes } from '../curriculum/index.js';
import type { Mistake, WorkedExample } from '../quizzes/index.js';
import { MAX_BACK, MAX_FRONT } from './grounding.js';

export const DIFFICULTIES = ['easy', 'medium', 'hard'] as const;
export type CardDifficulty = (typeof DIFFICULTIES)[number];

export interface PlainCard {
  readonly front: string;
  readonly back: string;
}

const sentence = (text: string): string => `${/^[a-z]/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text}${/[.!?]$/.test(text) ? '' : '.'}`;
const fits = (card: PlainCard): boolean => card.front.length <= MAX_FRONT && card.back.length <= MAX_BACK && card.front !== '' && card.back !== '';

/** The syllabus notes of a topic as plain text, for a writer that works from a note. */
export const notesText = (topic: TopicNotes): string => [topic.summary, ...topic.facts.map((f) => `${f.term}: ${sentence(f.meaning)}`)].join('\n');

/**
 * Every card the syllabus notes can give on a topic, best first for the difficulty asked for. Easy starts from the word
 * and asks for its meaning. Hard starts from the meaning and asks for the word, and brings the number problems forward.
 */
export function topicCards(topic: TopicNotes, problems: readonly WorkedExample[], difficulty: CardDifficulty, focus: string): PlainCard[] {
  const meanings = topic.facts.map((f): PlainCard => ({ front: `${topic.name}: what does “${f.term}” mean?`, back: sentence(f.meaning) }));
  const names = topic.facts.map((f): PlainCard => ({ front: `${topic.name}: what is this called? “${sentence(f.meaning)}”`, back: f.term }));
  const sums = problems.map((p): PlainCard => ({ front: p.prompt, back: `${p.answer}. Working: ${p.explanation}` })).filter((c) => standsAlone(c.front));
  const turns = (...lists: ReadonlyArray<readonly PlainCard[]>): PlainCard[] => Array.from({ length: Math.max(...lists.map((l) => l.length)) }, (_, i) => lists.flatMap((l) => l[i] ?? [])).flat();
  const ordered = difficulty === 'easy' ? [...meanings, ...sums, ...names] : difficulty === 'medium' ? [...turns(meanings, sums), ...names] : [...turns(names, [...sums].reverse()), ...meanings];
  const words = focus.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const wanted = (c: PlainCard): boolean => words.some((w) => `${c.front} ${c.back}`.toLowerCase().includes(w));
  return [...ordered.filter(wanted), ...ordered.filter((c) => !wanted(c))].filter(fits);
}

/** False for a question that means nothing without its list of answers. */
const standsAlone = (prompt: string): boolean => !/\b(which|what|one) of (these|the following)\b|\bof these are right\b|\bwhich option\b/i.test(prompt);

/** A card from a question the student got wrong, or null when the question cannot be asked without its answers. */
export function mistakeCard(m: Mistake): PlainCard | null {
  // Both wordings: the ones the question bank uses now, and those it used when the student may have answered.
  const name = /^(?:(.+): (?:which of these matches|what is being described\?)|Which of these matches the description:) "(.+)"\??$/s.exec(m.prompt);
  const meaning = /^(.+): (?:which option goes with|what goes with|what is true of) "(.+)"\?$/s.exec(m.prompt);
  const card = name
    ? { front: `${m.topic}: what is this called? “${name[2] ?? ''}”`, back: m.correctAnswer }
    : meaning
      ? { front: `${m.topic}: what does “${meaning[2] ?? ''}” mean?`, back: sentence(m.correctAnswer) }
      : standsAlone(m.prompt) ? { front: m.prompt, back: `${m.correctAnswer}. Why: ${m.explanation}` } : null;
  return card && fits(card) ? card : null;
}
