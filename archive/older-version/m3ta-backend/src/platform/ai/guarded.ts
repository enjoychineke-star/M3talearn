import { AiError } from './anthropic.js';
import { conflict, unavailable } from '../errors.js';
import type { Logger } from '../logger.js';
import type { CircuitBreaker } from './breaker.js';
import type { Reservation, TokenBudget } from './budget.js';

export interface GuardedDeps {
  readonly budget: TokenBudget;
  readonly breaker: CircuitBreaker;
  readonly log: Logger;
  readonly now: () => Date;
  /** The whole-call deadline in milliseconds. */
  readonly timeoutMs: number;
}

export interface GuardedUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
}

export interface GuardedCall<T extends GuardedUsage> {
  readonly userId: string;
  /** Words for the log line, e.g. "flashcard writing". */
  readonly feature: string;
  /** True when the call costs money, so the daily budgets apply. */
  readonly metered: boolean;
  /** Worst-case tokens to hold back before the call. */
  readonly reserveTokens: number;
  /** Fires when nobody is waiting for the answer any more. */
  readonly clientSignal: AbortSignal;
  run(signal: AbortSignal): Promise<T>;
}

/**
 * Runs one model call behind the shared rails: the circuit breaker (fail fast while the model is down), the daily token
 * budgets (reserve the worst case, settle on what was really used), a deadline, and cancellation when the client leaves.
 * Returns the result, or throws a 503 (model failed or timed out), a 429 (budget) or a 409 (client cancelled). The model's
 * own error text is logged, never returned.
 */
export async function runGuarded<T extends GuardedUsage>(deps: GuardedDeps, call: GuardedCall<T>): Promise<T> {
  const { budget, breaker, log } = deps;
  if (!breaker.allow()) throw unavailable('The card writer is having trouble right now. Try again in a minute.', breaker.retryAfterSec());

  let reservation: Reservation | null = null;
  let outcome: 'ok' | 'failed' | 'timeout' | 'client' = 'failed';
  let result: T | null = null;
  let failure: unknown = null;
  const ctl = new AbortController();
  const onClient = (): void => ctl.abort('client');
  if (call.clientSignal.aborted) ctl.abort('client');
  else call.clientSignal.addEventListener('abort', onClient, { once: true });
  const timer = setTimeout(() => ctl.abort('timeout'), deps.timeoutMs);
  try {
    if (call.metered) {
      try {
        reservation = await budget.reserve(call.userId, call.reserveTokens, deps.now());
      } catch (error) {
        breaker.release();
        throw error;
      }
    }
    const stopped = new Promise<'stopped'>((resolve) => {
      if (ctl.signal.aborted) resolve('stopped');
      else ctl.signal.addEventListener('abort', () => resolve('stopped'), { once: true });
    });
    const pending = call.run(ctl.signal);
    pending.catch(() => undefined); // a late failure after the deadline must not crash the process
    try {
      const step = await Promise.race([pending, stopped]);
      if (step === 'stopped') outcome = ctl.signal.reason === 'client' ? 'client' : 'timeout';
      else {
        result = step;
        outcome = 'ok';
      }
    } catch (error) {
      failure = error;
      outcome = ctl.signal.aborted && ctl.signal.reason === 'client' ? 'client' : 'failed';
    }
  } finally {
    clearTimeout(timer);
    call.clientSignal.removeEventListener('abort', onClient);
    ctl.abort('done');
    if (outcome === 'ok') breaker.success();
    else if (outcome === 'client') breaker.release();
    else breaker.failure();
    if (reservation) {
      // A good answer is charged what it really used. Anything else is charged the full reservation (the model may
      // have worked, and a student who cancels still costs money), except a failure that never reached the model.
      const cost = outcome === 'ok' && result ? result.inputTokens + result.outputTokens : outcome === 'failed' && failure instanceof AiError && !failure.started ? 0 : reservation.tokens;
      await budget.settle(reservation, cost).catch((error: unknown) => log.error({ ai: { feature: call.feature, message: error instanceof Error ? error.message : 'settle failed' } }, 'budget could not be settled'));
    }
    if (outcome !== 'ok') log.warn({ ai: { feature: call.feature, outcome, reason: failure instanceof Error ? failure.message : String(ctl.signal.reason) } }, 'model call failed');
  }
  if (outcome === 'client') throw conflict('Cancelled.');
  if (outcome !== 'ok' || !result) throw unavailable('The card writer did not answer. Try again in a moment.', 10);
  return result;
}
