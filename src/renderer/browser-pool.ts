import type { BrowserContext } from "playwright";
import { openBrowser, type BrowserSession } from "./browser.js";

const PAGES_PER_BROWSER = 100;

interface Slot {
  opening: Promise<BrowserSession>;
  started: number;
  active: number;
  retired: boolean;
}

/**
 * One browser for a job, replaced every 100 pages and after a crash. The old one finishes the pages
 * it has before it closes, so two can overlap for a moment.
 */
export class BrowserPool {
  private current: Slot | undefined;
  private readonly slots = new Set<Slot>();
  private closed = false;

  constructor(private readonly pagesPerBrowser = PAGES_PER_BROWSER) {}

  async userAgent(): Promise<string> {
    return (await this.slot().opening).userAgent;
  }

  async use<T>(work: (context: BrowserContext) => Promise<T>): Promise<T> {
    const slot = this.slot();
    slot.started++;
    slot.active++;
    try {
      return await work((await slot.opening).context);
    } finally {
      slot.active--;
      await this.closeIfDone(slot);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    await Promise.all([...this.slots].map((slot) => this.closeSlot(slot)));
  }

  private slot(): Slot {
    if (this.closed) throw new Error("The browser is closed.");
    if (this.current && !this.current.retired && this.current.started < this.pagesPerBrowser) return this.current;
    const previous = this.current;
    // Playwright would end the whole process on Ctrl+C. The job has to save its results first.
    const slot: Slot = { opening: openBrowser({ handleSIGINT: false }), started: 0, active: 0, retired: false };
    this.current = slot;
    this.slots.add(slot);
    slot.opening.then(
      ({ browser }) => {
        browser.on("disconnected", () => (slot.retired = true));
        if (!browser.isConnected()) slot.retired = true;
      },
      () => (slot.retired = true),
    );
    if (previous) {
      previous.retired = true;
      void this.closeIfDone(previous);
    }
    return slot;
  }

  private async closeIfDone(slot: Slot): Promise<void> {
    if (slot.retired && slot.active === 0) await this.closeSlot(slot);
  }

  private async closeSlot(slot: Slot): Promise<void> {
    slot.retired = true;
    this.slots.delete(slot);
    const session = await slot.opening.catch(() => undefined);
    await session?.close();
  }
}
