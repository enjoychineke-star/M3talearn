import { LEVELS, type Level } from '../../platform/levels.js';
import type { TopicNotes } from './data.js';

/** Words that say nothing about the topic. */
const STOP = new Set(
  ('a an and are as at be but by can could do does for from give go has have help how i if in into is it its just know learn let like make me mean means more my need no not of ok on one or our out please '
    + 'say see show so some something teach tell than that the their them then there these they this to topic understand us use used want was we what whats when where which who whose why will with would you your '
    + 'explain example examples simple another way step steps question questions quiz test about define definition describe difference between main types type calculate find solve work out many much happen happens please jss ss jss1 jss2 jss3 ss1 ss2 ss3').split(' '),
);

/** Lower case, letters and digits only, and a light trim of endings so "cells" finds "cell". */
export function words(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/['’]s?\b/g, '')
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    .map((w) => (w.length > 3 ? w.replace(/(?:ies)$/, 'y').replace(/(?:sses)$/, 'ss').replace(/([^s])s$/, '$1') : w));
}

/** Whether two words differ by no more than `max` typing slips (a wrong, missing, extra or swapped letter). */
function near(a: string, b: string, max: number): boolean {
  if (Math.abs(a.length - b.length) > max) return false;
  let before: number[] = [];
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      let best = Math.min((row[j] ?? 0) + 1, (next[j - 1] ?? 0) + 1, (row[j - 1] ?? 0) + change);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, (before[j - 2] ?? 0) + 1);
      next.push(best);
    }
    if (Math.min(...next) > max) return false;
    before = row;
    row = next;
  }
  return (row[b.length] ?? max + 1) <= max;
}

interface Entry {
  readonly notes: TopicNotes;
  readonly name: ReadonlySet<string>;
  readonly nameText: string;
  readonly subject: ReadonlySet<string>;
  readonly terms: ReadonlyArray<ReadonlySet<string>>;
  readonly body: ReadonlySet<string>;
}

export interface Match {
  readonly notes: TopicNotes;
  readonly score: number;
  /** How much of what was asked this topic covers, from 0 to 1. */
  readonly coverage: number;
}

/** Finds the topics a sentence is about. Small, in memory, and the same answer every time. */
export class TopicSearch {
  private readonly entries: Entry[];
  /** How telling a word is: one that appears in a few topics counts for much more than one found everywhere. */
  private readonly weight: ReadonlyMap<string, number>;
  /** The words of the subjects' names. They narrow a search down, but say nothing about the topic. */
  private readonly subjects: ReadonlySet<string>;

  constructor(topics: Iterable<TopicNotes>) {
    this.entries = [...topics].map((notes) => ({
      notes,
      name: new Set(words(notes.name)),
      nameText: words(notes.name).join(' '),
      subject: new Set(words(notes.subjectName)),
      terms: notes.facts.map((f) => new Set(words(f.term))),
      body: new Set(words([notes.summary, ...notes.facts.map((f) => `${f.term} ${f.meaning}`)].join(' '))),
    }));
    this.subjects = new Set(this.entries.flatMap((e) => [...e.subject]));
    const counts = new Map<string, number>();
    for (const e of this.entries) for (const w of new Set([...e.name, ...e.body])) counts.set(w, (counts.get(w) ?? 0) + 1);
    this.weight = new Map([...counts].map(([w, n]) => [w, Math.log(1 + this.entries.length / n)]));
  }

  /** The word itself when the notes use it, otherwise the closest one they do use. "photosyntesis" finds "photosynthesis". */
  private known(word: string): string {
    if (this.weight.has(word) || this.subjects.has(word) || word.length < 5 || /\d/.test(word)) return word;
    const slips = word.length >= 8 ? 2 : 1;
    for (let max = 1; max <= slips; max++) {
      for (const w of this.weight.keys()) if (w[0] === word[0] && w.length >= 5 && near(word, w, max)) return w;
    }
    return word;
  }

  /** The telling words of a sentence, with typing slips mended. */
  terms(text: string): string[] {
    return words(text).map((w) => this.known(w));
  }

  find(text: string, level: Level | null = null, limit = 5): Match[] {
    const said = this.terms(text);
    const asked = [...new Set(said)];
    if (asked.length === 0) return [];
    const phrase = ` ${said.join(' ')} `;
    const out: Match[] = [];
    // A word the notes never use is as telling as the rarest one they do: it means this is probably about something else.
    const rarest = Math.log(1 + this.entries.length);
    const total = asked.reduce((sum, w) => sum + (this.weight.get(w) ?? (this.subjects.has(w) ? 0 : rarest)), 0);
    for (const e of this.entries) {
      let score = 0;
      let covered = 0;
      for (const w of asked) {
        const weight = this.weight.get(w) ?? 0;
        if (e.body.has(w) || e.name.has(w) || e.subject.has(w)) covered += weight;
        if (e.name.has(w)) score += 3 * weight;
        else if (e.terms.some((t) => t.has(w))) score += 1.6 * weight;
        else if (e.body.has(w)) score += 0.6 * weight;
      }
      if (score === 0) continue;
      // The whole name, or a whole key term, being said is the strongest sign there is.
      if (e.nameText && phrase.includes(` ${e.nameText} `)) score += 12;
      else if (e.terms.some((t) => t.size > 0 && [...t].every((w) => asked.includes(w)))) score += 6;
      if (asked.some((w) => e.subject.has(w))) score += 3;
      if (level) score += e.notes.level === level ? 1.5 : Math.max(0, 1 - 0.3 * Math.abs(LEVELS.indexOf(e.notes.level) - LEVELS.indexOf(level)));
      out.push({ notes: e.notes, score, coverage: total > 0 ? Math.min(1, covered / total) : 0 });
    }
    return out.sort((a, b) => b.score - a.score || a.notes.id.localeCompare(b.notes.id)).slice(0, limit);
  }
}
