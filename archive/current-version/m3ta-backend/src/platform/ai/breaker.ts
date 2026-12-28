/**
 * Stops sending students to a model that keeps failing. After `threshold` failures in a row it opens for
 * `cooldownMs` (calls fail at once instead of making students wait for a timeout), then lets one call through to
 * find out whether the model is back. Lives in memory: each app instance learns about an outage on its own.
 */
export class CircuitBreaker {
  private failures = 0;
  private openUntil = 0;
  private probing = false;
  private readonly threshold: number;
  private readonly cooldownMs: number;
  private readonly clock: () => number;

  constructor(
    threshold: number,
    cooldownMs: number,
    clock: () => number = Date.now,
  ) {
    this.threshold = threshold;
    this.cooldownMs = cooldownMs;
    this.clock = clock;
  }

  /** May a call go ahead right now? A true answer for a probe must be followed by success() or failure(). */
  allow(): boolean {
    if (this.failures < this.threshold) return true;
    if (this.clock() < this.openUntil) return false;
    if (this.probing) return false;
    this.probing = true;
    return true;
  }

  success(): void {
    this.failures = 0;
    this.probing = false;
  }

  failure(): void {
    this.failures += 1;
    this.probing = false;
    if (this.failures >= this.threshold) this.openUntil = this.clock() + this.cooldownMs;
  }

  /** Seconds a caller should wait before trying again while open. */
  retryAfterSec(): number {
    return Math.max(1, Math.ceil((this.openUntil - this.clock()) / 1000));
  }

  /** A call that ended without telling us anything about the model (the student pressed Stop). */
  release(): void {
    this.probing = false;
  }
}
