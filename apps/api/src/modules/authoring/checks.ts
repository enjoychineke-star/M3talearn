import { createHash } from 'node:crypto';
import { z } from 'zod';
import { evaluate, ExpressionError } from './expression.js';

const text = (min: number, max: number) =>
  z
    .string()
    .trim()
    .min(min)
    .max(max)
    // Postgres text cannot hold NUL bytes.
    .refine((s) => !s.includes('\u0000'), 'contains characters we cannot use');

export const numericSchema = z.object({ expression: text(1, 200), decimalPlaces: z.number().int().min(0).max(6) });
export type NumericCheck = z.infer<typeof numericSchema>;

/** The shape of a question, from a person or from a model. The correct answer is always first. */
export const draftSchema = z.object({
  difficulty: z.number().int().min(1).max(3),
  prompt: text(10, 600),
  options: z.array(text(1, 200)).length(4),
  explanation: text(10, 2000),
  numeric: numericSchema.nullish(),
});
export type DraftInput = z.infer<typeof draftSchema>;

export type CheckResult =
  | { readonly ok: true; readonly status: 'passed' | 'unchecked'; readonly note: string }
  | { readonly ok: false; readonly reason: string };

const normalise = (value: string): string => value.toLowerCase().replace(/\s+/g, ' ').trim();

/** Two questions with the same words, ignoring case, spacing and maths markers, are the same question. */
export const promptKey = (prompt: string): string => createHash('sha256').update(normalise(prompt).replaceAll('$', '')).digest('hex');

/** The number an answer starts with ("12 cm" gives 12), or null. */
export function leadingNumber(answer: string): number | null {
  const m = /^\s*([+-]?(?:\d+\.?\d*|\.\d+))/.exec(answer.replaceAll('$', '').replaceAll(',', ''));
  return m?.[1] === undefined ? null : Number(m[1]);
}

const roundTo = (value: number, places: number): number => Number(value.toFixed(places));

/**
 * What code can establish about a question without trusting whoever wrote it:
 * four different answers, a prompt that is not an answer, and, when the answer is a number, that the number is right.
 * A numeric question that fails is rejected outright. One with nothing to recompute is passed on as "unchecked":
 * a person must still verify the working.
 */
export function checkDraft(draft: DraftInput): CheckResult {
  const options = draft.options.map(normalise);
  if (new Set(options).size !== 4) return { ok: false, reason: 'Two of the four answers are the same.' };
  if (options.some((o) => o === normalise(draft.prompt))) return { ok: false, reason: 'An answer repeats the question.' };
  if (options.some((o) => /^(all|none) of the (above|these)$/.test(o))) return { ok: false, reason: '"All/none of the above" is not allowed.' };

  if (!draft.numeric) return { ok: true, status: 'unchecked', note: 'Not machine-checked: a person must verify the working.' };

  let computed: number;
  try {
    computed = evaluate(draft.numeric.expression);
  } catch (error) {
    return { ok: false, reason: `The check expression could not be calculated (${error instanceof ExpressionError ? error.message : 'error'}).` };
  }
  const expected = roundTo(computed, draft.numeric.decimalPlaces);
  const numbers = draft.options.map(leadingNumber);
  if (numbers.some((n) => n === null)) return { ok: false, reason: 'A numeric question needs every answer to start with a number.' };
  const [correct, ...wrong] = numbers as number[];
  if (correct === undefined || roundTo(correct, draft.numeric.decimalPlaces) !== expected) {
    return { ok: false, reason: `The marked answer is ${String(correct)} but the working gives ${String(expected)}.` };
  }
  if (wrong.some((n) => roundTo(n, draft.numeric?.decimalPlaces ?? 0) === expected)) return { ok: false, reason: 'A wrong answer has the same value as the right one.' };
  return { ok: true, status: 'passed', note: `Recomputed: ${draft.numeric.expression} = ${String(expected)}.` };
}
