import type { Difficulty } from '../evaluator.js';
import jss1 from './jss1.js';
import jss2 from './jss2.js';
import jss3 from './jss3.js';
import junior from './junior.js';
import ss1 from './ss1.js';
import ss2 from './ss2.js';
import ss3 from './ss3.js';

/** A question written by hand: something to work out or apply, where the notes only give words and their meanings. */
export interface Written {
  readonly topicId: string;
  readonly difficulty: Difficulty;
  readonly prompt: string;
  /** The right answer first. */
  readonly options: readonly [string, string, string, string];
  readonly explanation: string;
}

/**
 * Reads the format of the files here: "# topic.id" starts a topic, and each line after it is one question,
 * "difficulty | question | right answer | wrong | wrong | wrong | why". A line that does not fit stops the server.
 */
export function parseWritten(text: string): Written[] {
  const out: Written[] = [];
  let topicId = '';
  for (const line of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    if (line.startsWith('# ')) {
      topicId = line.slice(2);
      continue;
    }
    const [level = '', prompt = '', a = '', b = '', c = '', d = '', explanation = '', ...rest] = line.split(' | ').map((p) => p.trim());
    if (!topicId || !/^[123]$/.test(level) || !explanation || rest.length > 0) throw new Error(`Not a question (${topicId}): ${line}`);
    out.push({ topicId, difficulty: Number(level) as Difficulty, prompt, options: [a, b, c, d], explanation });
  }
  return out;
}

/** Every question written by hand. */
export const written = (): Written[] => [jss1, junior, jss2, jss3, ss1, ss2, ss3].flatMap(parseWritten);
