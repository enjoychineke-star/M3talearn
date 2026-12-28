/**
 * Grounding: a flashcard is only kept if it can point at the sentence in the student's own note that it came from.
 * The writer (a model, or the basic writer) must give a quote; code then checks the quote is really in the note, word
 * for word, and that the answer is made of words the note uses. A card that fails is thrown away, so a model that
 * invents facts cannot put them in front of a student as if they came from their notes.
 */
export const MIN_QUOTE_CHARS = 20;
export const MAX_FRONT = 300;
export const MAX_BACK = 600;
export const MAX_QUOTE = 400;
/** The share of the answer's longer words that must appear in the note. */
export const MIN_SUPPORT = 0.4;

/** Case, spacing, curly quotes and dashes should not make a true quote look false. */
export function normalize(text: string): string {
  return text
    .normalize('NFKC')
    .replace(/[‘’‚‛′]/g, "'")
    .replace(/[“”„‟″]/g, '"')
    .replace(/[‐-―−]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

/** Whitespace collapsed, case kept: what is shown to the student as the citation. */
export const tidy = (text: string): string => text.replace(/\s+/g, ' ').trim();

const wordsOf = (text: string): string[] => text.match(/\p{L}{4,}/gu) ?? [];
/** "absorbs" and "absorb" are the same word for this purpose. */
const stem = (word: string): string => (word.length > 4 && word.endsWith('s') ? word.slice(0, -1) : word);

/** The share (0 to 1) of the answer's words of four letters or more that the note also uses. 1 when there is nothing to check. */
export function support(answer: string, normalizedNote: string): number {
  const words = wordsOf(normalize(answer));
  if (words.length === 0) return 1;
  const known = new Set(wordsOf(normalizedNote).map(stem));
  return words.filter((w) => known.has(stem(w))).length / words.length;
}

export interface Candidate {
  readonly front: string;
  readonly back: string;
  readonly quote: string;
}

export type Verdict = { readonly ok: true; readonly card: Candidate } | { readonly ok: false; readonly reason: 'shape' | 'quote_missing' | 'quote_too_short' | 'answer_unsupported' };

/** Checks one card from a writer (untrusted) against the note, already passed through normalize(). */
export function verify(raw: unknown, normalizedNote: string): Verdict {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ok: false, reason: 'shape' };
  const { front, back, quote } = raw as Record<string, unknown>;
  if (typeof front !== 'string' || typeof back !== 'string' || typeof quote !== 'string') return { ok: false, reason: 'shape' };
  const card = { front: tidy(front), back: tidy(back), quote: tidy(quote) };
  if (card.front === '' || card.back === '' || card.front.length > MAX_FRONT || card.back.length > MAX_BACK || card.quote.length > MAX_QUOTE) return { ok: false, reason: 'shape' };
  if (card.quote.length < MIN_QUOTE_CHARS) return { ok: false, reason: 'quote_too_short' };
  if (!normalizedNote.includes(normalize(card.quote))) return { ok: false, reason: 'quote_missing' };
  if (support(card.back, normalizedNote) < MIN_SUPPORT) return { ok: false, reason: 'answer_unsupported' };
  return { ok: true, card };
}
