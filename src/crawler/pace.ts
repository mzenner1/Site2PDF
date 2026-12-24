import { setTimeout as sleep } from "node:timers/promises";

const MAX_PAUSE_MS = 120_000;

/** Spaces out page visits across the whole job, and pauses them all when the site asks. */
export class Pace {
  private nextVisitAt = 0;
  private pausedUntil = 0;
  private pausesInARow = 0;

  constructor(
    private delayMs: number,
    private readonly backoffBaseMs: number,
    private readonly signal: AbortSignal,
  ) {}

  /** Crawl-delay can only make the job slower than the user's own setting. */
  slowDownTo(delayMs: number): void {
    this.delayMs = Math.max(this.delayMs, delayMs);
  }

  /** Resolves when the caller may visit a page. */
  async turn(): Promise<void> {
    for (;;) {
      this.signal.throwIfAborted();
      const wait = Math.max(this.nextVisitAt, this.pausedUntil) - Date.now();
      if (wait <= 0) break;
      await sleep(wait, undefined, { signal: this.signal });
    }
    this.nextVisitAt = Date.now() + this.delayMs;
  }

  pause(retryAfterMs: number | undefined): void {
    // Several pages in flight can report the same slowdown. Count it once.
    const alreadyPaused = this.pausedUntil > Date.now();
    if (!alreadyPaused) this.pausesInARow++;
    const wait = retryAfterMs ?? this.backoffBaseMs * 2 ** (this.pausesInARow - 1);
    this.pausedUntil = Math.max(this.pausedUntil, Date.now() + Math.min(wait, MAX_PAUSE_MS));
  }

  succeeded(): void {
    this.pausesInARow = 0;
  }
}
