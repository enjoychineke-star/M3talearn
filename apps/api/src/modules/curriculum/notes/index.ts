import { LEVELS, type Level } from '../../../platform/levels.js';
import { agriculture, basicTechnology, computer, furtherMaths, homeEconomics, phe } from './applied.js';
import biology from './biology.js';
import chemistry from './chemistry.js';
import { accounting, businessStudies, commerce, economics } from './commercial.js';
import crs from './crs.js';
import english from './english.js';
import government from './government.js';
import { civic, geography, history, irs, socialStudies } from './humanities.js';
import literature from './literature.js';
import mathematics from './mathematics.js';
import physics from './physics.js';

/** One thing to know: "Osmosis" and what it is. */
export interface Fact {
  readonly term: string;
  readonly meaning: string;
}

export interface NoteTopic {
  readonly level: Level;
  readonly name: string;
  readonly summary: string;
  readonly facts: readonly Fact[];
}

/** Splits "term = meaning" at the first " = " that is not inside $…$ maths. */
function splitFact(line: string): Fact | null {
  let maths = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '$') maths = !maths;
    if (!maths && line.startsWith(' = ', i)) return { term: line.slice(0, i).trim(), meaning: line.slice(i + 3).trim() };
  }
  return null;
}

/**
 * Reads the notes format: "## jss1" starts a class, "# Name" starts a topic, the next line is its summary, and every
 * line after that is "term = meaning". A line that does not fit is a mistake in the notes, so it stops the server.
 */
export function parseNotes(text: string): NoteTopic[] {
  const topics: Array<{ level: Level; name: string; summary: string; facts: Fact[] }> = [];
  let level: Level | undefined;
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('## ')) {
      level = LEVELS.find((l) => l === line.slice(3));
      if (!level) throw new Error(`Unknown class in the notes: ${line}`);
    } else if (line.startsWith('# ')) {
      if (!level) throw new Error(`Topic before any class: ${line}`);
      topics.push({ level, name: line.slice(2), summary: '', facts: [] });
    } else {
      const topic = topics.at(-1);
      if (!topic) throw new Error(`Text before any topic: ${line}`);
      if (!topic.summary) topic.summary = line;
      else {
        const fact = splitFact(line);
        if (!fact) throw new Error(`Not "term = meaning" in ${topic.name}: ${line}`);
        topic.facts.push(fact);
      }
    }
  }
  return topics;
}

export const NOTES = {
  mathematics, english, physics, chemistry, biology, crs, irs, literature, government, civic, history, geography, economics, commerce, accounting,
  agriculture, computer, furthermaths: furtherMaths, socialstudies: socialStudies, businessstudies: businessStudies, basictechnology: basicTechnology,
  homeeconomics: homeEconomics, phe,
} as const;
export type SubjectId = keyof typeof NOTES;
