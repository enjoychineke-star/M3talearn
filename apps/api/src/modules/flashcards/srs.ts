/**
 * Spaced repetition: a card you know well comes back less and less often; a card you forget comes back soon.
 * This is the SM-2 idea (each card has an "ease" that grows when it is easy and shrinks when it is not), with four
 * answers instead of six grades and a ten-minute relearning step. Pure functions, no clock and no database.
 */
export const RATINGS = ['again', 'hard', 'good', 'easy'] as const;
export type Rating = (typeof RATINGS)[number];

export const START_EASE = 2.5;
export const MIN_EASE = 1.3;
export const MAX_EASE = 3;
export const MAX_INTERVAL_DAYS = 365;
export const AGAIN_MINUTES = 10;
const MINUTES_PER_DAY = 24 * 60;

export interface CardState {
  /** Answers in a row that were not "again". */
  readonly reps: number;
  readonly intervalDays: number;
  readonly ease: number;
  readonly lapses: number;
}

export interface Scheduled extends CardState {
  /** Minutes from now until the card is due. */
  readonly dueInMinutes: number;
}

export const NEW_CARD: CardState = { reps: 0, intervalDays: 0, ease: START_EASE, lapses: 0 };

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
/** Two decimals, so 2.5 - 0.2 is 2.3 and not 2.3000000000000003. */
const cents = (value: number): number => Math.round(value * 100) / 100;

/** The card's new state after an answer. */
export function schedule(card: CardState, rating: Rating): Scheduled {
  if (rating === 'again') {
    return { reps: 0, intervalDays: 0, ease: cents(clamp(card.ease - 0.2, MIN_EASE, MAX_EASE)), lapses: card.lapses + 1, dueInMinutes: AGAIN_MINUTES };
  }
  let interval: number;
  let ease = card.ease;
  if (rating === 'hard') {
    interval = Math.max(1, Math.round(card.intervalDays * 1.2));
    ease -= 0.15;
  } else if (rating === 'good') {
    interval = card.reps === 0 ? 1 : card.reps === 1 ? 3 : Math.max(card.intervalDays + 1, Math.round(card.intervalDays * card.ease));
  } else {
    interval = card.reps === 0 ? 4 : Math.max(card.intervalDays + 1, Math.round(card.intervalDays * card.ease * 1.3));
    ease += 0.15;
  }
  const intervalDays = clamp(interval, 1, MAX_INTERVAL_DAYS);
  return { reps: card.reps + 1, intervalDays, ease: cents(clamp(ease, MIN_EASE, MAX_EASE)), lapses: card.lapses, dueInMinutes: intervalDays * MINUTES_PER_DAY };
}
