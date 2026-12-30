import { createHash } from 'node:crypto';
import type { Difficulty } from './evaluator.js';
import { generated } from './generators.js';
import { written } from './written/index.js';

/** What a topic's questions are made from. The curriculum's study notes fit this. */
export interface BankTopic {
  readonly id: string;
  readonly name: string;
  readonly subject: string;
  readonly level: string;
  readonly position: number;
  readonly facts: ReadonlyArray<{ readonly term: string; readonly meaning: string }>;
}

export interface BuiltQuestion {
  readonly id: string;
  readonly topicId: string;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  readonly options: readonly [string, string, string, string];
  readonly explanation: string;
  /** Questions with the same concept test the same idea, so one quiz should not ask both. */
  readonly concept: string;
}

const hash = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 20);
const sentence = (text: string): string => (/^[a-z]/.test(text) ? text.charAt(0).toUpperCase() + text.slice(1) : text);
/** Bold, unless the words hold maths or stars of their own. */
const bold = (text: string): string => (/[$*]/.test(text) ? text : `**${text}**`);
const same = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Always picks the same three "others" for a question, but different ones for different questions. */
function pickThree<T>(items: readonly T[], seed: string, key: (item: T) => string): T[] {
  return [...items].sort((a, b) => hash(seed + key(a)).localeCompare(hash(seed + key(b)))).slice(0, 3);
}

/**
 * Turns study notes into questions. Each fact gives two: "which one is this?" and "which describes it?". Each topic also
 * gives harder ones that ask for the pair that does not match. Wrong answers come from the same topic, so they are
 * believable, and always from facts with a different meaning, so only one answer is right.
 */
export function questionsFromNotes(topic: BankTopic): BuiltQuestion[] {
  const out: BuiltQuestion[] = [];
  const { facts } = topic;
  const make = (kind: string, concept: string, difficulty: Difficulty, prompt: string, options: string[], explanation: string): void => {
    if (options.length !== 4 || new Set(options.map((o) => o.toLowerCase())).size !== 4) return;
    out.push({ id: `n${hash([topic.id, kind, prompt, ...options].join('\n'))}`, topicId: topic.id, difficulty, prompt, options: options as unknown as BuiltQuestion['options'], explanation, concept: `${topic.id}#${concept}` });
  };
  facts.forEach((fact, i) => {
    const others = facts.filter((f) => f !== fact && !same(f.term, fact.term) && !same(f.meaning, fact.meaning));
    const answer = `${bold(fact.term)}: ${fact.meaning}.`;
    make('term', `f${i}`, 1, `${topic.name}: what is being described? "${sentence(fact.meaning)}"`, [fact.term, ...pickThree(others, `t${i}${topic.id}`, (f) => f.term).map((f) => f.term)], answer);
    make('meaning', `f${i}`, 2, `${topic.name}: ${fact.meaning.length < 25 ? 'what goes with' : 'what is true of'} "${fact.term}"?`, [sentence(fact.meaning), ...pickThree(others, `m${i}${topic.id}`, (f) => f.term).map((f) => sentence(f.meaning))], answer);
  });
  // The odd one out: three true pairs and one with the wrong meaning.
  for (let i = 0; i + 1 < facts.length && i < 4; i += 2) {
    const [a, b] = [facts[i], facts[i + 1]];
    if (!a || !b) continue;
    const pair = (term: string, meaning: string): string => `${term}: ${meaning}`;
    const rest = pickThree(facts.filter((f) => f !== a), `p${i}${topic.id}`, (f) => f.term);
    make('pairs', `p${i}`, 3, i === 0 ? `${topic.name}: which of these pairs is NOT correct?` : `${topic.name}: three of these are right. Which one is wrong?`, [pair(a.term, b.meaning), ...rest.map((f) => pair(f.term, f.meaning))], `The correct match is ${bold(a.term)}: ${a.meaning}.`);
  }
  return out;
}

/** The whole built-in bank: questions from the notes, number problems, and questions written by hand. */
export function buildBank(topics: readonly BankTopic[]): BuiltQuestion[] {
  const known = new Set(topics.map((t) => t.id));
  const numbers = generated().map((g): BuiltQuestion => {
    if (!known.has(g.topicId)) throw new Error(`Number problems for a topic that does not exist: ${g.topicId}`);
    return { id: `g${hash([g.topicId, g.kind, g.prompt, ...g.options].join('\n'))}`, topicId: g.topicId, difficulty: g.difficulty, prompt: g.prompt, options: g.options, explanation: g.explanation, concept: `${g.topicId}#${g.kind}` };
  });
  const byHand = written().map((q): BuiltQuestion => {
    if (!known.has(q.topicId)) throw new Error(`A question for a topic that does not exist: ${q.topicId}`);
    const id = hash([q.topicId, q.prompt, ...q.options].join('\n'));
    return { id: `w${id}`, topicId: q.topicId, difficulty: q.difficulty, prompt: q.prompt, options: q.options, explanation: q.explanation, concept: `${q.topicId}#w${id}` };
  });
  return [...topics.flatMap(questionsFromNotes), ...numbers, ...byHand];
}
