import { randomUUID } from "node:crypto";
import type { Job, PageRecord, SkipReason } from "../shared/job.js";
import type { JobSettings } from "../shared/settings.js";

export function createJob(startUrl: string, settings: JobSettings): Job {
  return {
    id: randomUUID(),
    startUrl,
    settings,
    status: "queued",
    warnings: [],
    truncated: false,
    unvisited: 0,
    counts: { queued: 0, rendering: 0, done: 0, skipped: 0, blocked: 0, failed: 0 },
    createdAt: new Date().toISOString(),
  };
}

/** The live state of a job. All page changes go through here so that the counts stay right. */
export class JobState {
  constructor(
    readonly job: Job,
    private readonly onChange: () => void = () => undefined,
    /** Records of an earlier run. */
    readonly pages: PageRecord[] = [],
  ) {}

  addPage(url: string, depth: number): PageRecord {
    const page: PageRecord = { id: this.pages.length + 1, url, depth, status: "queued", warnings: [], attempts: 0 };
    this.pages.push(page);
    this.job.counts.queued++;
    this.onChange();
    return page;
  }

  updatePage(page: PageRecord, changes: Partial<PageRecord>): void {
    this.job.counts[page.status]--;
    Object.assign(page, changes);
    this.job.counts[page.status]++;
    this.onChange();
  }

  skipPage(page: PageRecord, skipReason: SkipReason, error?: string): void {
    this.updatePage(page, { status: "skipped", skipReason, error });
  }

  /** Closes the records of pages that a stopped job never got to. */
  skipUnfinished(error?: string): void {
    for (const page of this.pages) {
      if (page.status === "queued" || page.status === "rendering") this.skipPage(page, "cancelled", error);
    }
  }

  updateJob(changes: Partial<Job>): void {
    Object.assign(this.job, changes);
    this.onChange();
  }

  warn(message: string): void {
    if (!this.job.warnings.includes(message)) this.updateJob({ warnings: [...this.job.warnings, message] });
  }
}
