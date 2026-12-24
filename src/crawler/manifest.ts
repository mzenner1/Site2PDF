import { rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Manifest } from "../shared/job.js";

const MIN_INTERVAL_MS = 1_000;

/** Keeps manifest.json up to date without writing it more than once per second. */
export class ManifestWriter {
  private timer: NodeJS.Timeout | undefined;
  private writing: Promise<unknown> = Promise.resolve();
  private intervalMs = MIN_INTERVAL_MS;
  private closed = false;

  constructor(
    private readonly folder: string,
    private readonly read: () => Manifest,
  ) {}

  /** Call after every change. */
  readonly schedule = (): void => {
    if (this.timer || this.closed) return;
    this.timer = setTimeout(() => {
      // The timer is cleared only once the write ends, so slow writes cannot pile up.
      void this.write().finally(() => (this.timer = undefined));
    }, this.intervalMs);
  };

  /** Writes the final state. Throws if it cannot be saved. */
  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.timer);
    const failure = await this.write();
    if (failure) throw failure;
  }

  /** Resolves to the error if it failed. A later write may succeed, so only the last one matters. */
  private write(): Promise<Error | undefined> {
    const write = this.writing.then(async () => {
      const started = performance.now();
      let failure: Error | undefined;
      try {
        const file = path.join(this.folder, "manifest.json");
        await writeFile(`${file}.partial`, JSON.stringify(this.read(), null, 2));
        await rename(`${file}.partial`, file);
      } catch (error) {
        failure = error instanceof Error ? error : new Error(String(error));
      }
      // A job with very many pages has a large manifest. Spend at most a tenth of the time on it.
      this.intervalMs = Math.max(MIN_INTERVAL_MS, (performance.now() - started) * 10);
      return failure;
    });
    this.writing = write;
    return write;
  }
}
