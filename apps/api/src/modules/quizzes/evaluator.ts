/**
 * The adaptive evaluator: how one finished quiz changes a student's confidence and subject average.
 * Pure functions with no database, so the rules are easy to read and to test.
 *
 *  - Every answer is compared with what the student's current confidence predicted. Beating the prediction raises
 *    confidence, missing it lowers it. Harder questions weigh more.
 *  - A correct answer on a medium or hard question in under 1.5 seconds counts for half: it is almost certainly a guess.
 *  - One quiz moves confidence by at most 12 points, so a single bad day cannot undo real progress.
 *  - The subject average blends in the quiz result (75% old, 25% new).
 */
export type Difficulty = 1 | 2 | 3;

export const QUIZ_LENGTH = 5;
export const STARTING_CONFIDENCE = 60;
export const STARTING_SUBJECT_SCORE = 70;
export const GUESS_MS = 1500;
export const MAX_SWING = 12;

export interface AnswerRecord {
  readonly difficulty: Difficulty;
  readonly correct: boolean;
  readonly ms: number;
}

export interface Evaluation {
  readonly confidenceBefore: number;
  readonly confidenceAfter: number;
  readonly subjectBefore: number;
  readonly subjectAfter: number;
  /** Difficulty-weighted score of this quiz, 0-100. */
  readonly percent: number;
  readonly reasons: string[];
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The difficulty to aim at next: up after a right answer, down after a miss. */
export const nextDifficulty = (current: Difficulty, correct: boolean): Difficulty => (correct ? Math.min(3, current + 1) : Math.max(1, current - 1)) as Difficulty;

export function evaluateQuiz(input: { confidence: number; subjectScore: number; subjectName: string; answers: readonly AnswerRecord[] }): Evaluation {
  const before = input.confidence;
  let delta = 0;
  let guessed = 0;
  for (const a of input.answers) {
    const expected = clamp(0.3 + 0.6 * (before / 100) - 0.18 * (a.difficulty - 2), 0.1, 0.95);
    const isGuess = a.correct && a.difficulty >= 2 && a.ms < GUESS_MS;
    if (isGuess) guessed += 1;
    const credit = a.correct ? (isGuess ? 0.5 : 1) : 0;
    delta += 3.2 * (credit - expected) * (0.8 + 0.2 * a.difficulty);
  }
  const capped = Math.abs(delta) > MAX_SWING;
  const after = clamp(Math.round(before + clamp(delta, -MAX_SWING, MAX_SWING)), 5, 98);

  const total = input.answers.length;
  const right = input.answers.filter((a) => a.correct).length;
  const hardRight = input.answers.filter((a) => a.correct && a.difficulty === 3).length;
  const easyMisses = input.answers.filter((a) => !a.correct && a.difficulty === 1).length;
  const weightedRight = input.answers.reduce((sum, a) => sum + (a.correct ? a.difficulty : 0), 0);
  const weightedTotal = input.answers.reduce((sum, a) => sum + a.difficulty, 0);
  const percent = weightedTotal === 0 ? 0 : Math.round((weightedRight / weightedTotal) * 100);
  const subjectAfter = clamp(Math.round(input.subjectScore * 0.75 + ((weightedTotal === 0 ? 0 : weightedRight / weightedTotal) * 100) * 0.25), 0, 100);

  const reasons: string[] = [];
  reasons.push(`You answered ${right} of ${total} correctly${hardRight > 0 ? `, including ${plural(hardRight, 'hard question', 'hard questions')}` : ''}.`);
  if (after > before) reasons.push(`That beat what ${before}% confidence predicted, and hard questions count for more, so confidence goes up from ${before}% to ${after}%.`);
  else if (after < before) reasons.push(`That fell short of what ${before}% confidence predicted, so confidence goes down from ${before}% to ${after}%.${easyMisses > 0 ? ' Misses on easier questions weigh the most.' : ''}`);
  else reasons.push(`That matched what ${before}% confidence predicted, so it stays at ${before}%.`);
  if (guessed > 0) reasons.push(`${plural(guessed, 'correct answer was', 'correct answers were')} given in under 1.5 seconds on harder questions, so ${guessed === 1 ? 'it' : 'they'} counted for half. Take a moment to work each one through.`);
  if (capped) reasons.push(`One quiz can move confidence by at most ${MAX_SWING} points, so a single day can't undo your progress.`);
  reasons.push(`Your ${input.subjectName} average moves from ${input.subjectScore}% to ${subjectAfter}%.`);

  return { confidenceBefore: before, confidenceAfter: after, subjectBefore: input.subjectScore, subjectAfter, percent, reasons };
}
