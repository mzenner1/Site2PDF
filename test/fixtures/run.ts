import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { allowAnyAddress } from "../../src/crawler/address.js";
import { crawlSite, type CrawlOptions } from "../../src/crawler/crawl.js";
import { createJob, JobState } from "../../src/crawler/job-state.js";
import { jobSettingsSchema, type JobSettings } from "../../src/shared/settings.js";

export interface RunOptions extends Pick<CrawlOptions, "renderLimits" | "checkAddress"> {
  settings?: Partial<JobSettings>;
  signal?: AbortSignal;
  onChange?: (state: JobState) => void;
}

/** Runs a job against a fixture site in a temporary folder. */
export async function runJob(startUrl: string, { settings, signal, onChange, renderLimits, checkAddress }: RunOptions = {}) {
  const folder = await mkdtemp(path.join(tmpdir(), "site2pdf-crawl-"));
  const job = createJob(startUrl, jobSettingsSchema.parse({ delayMs: 0, concurrency: 4, ...settings }));
  const state: JobState = new JobState(job, () => onChange?.(state));
  await crawlSite({
    state,
    folder,
    signal: signal ?? new AbortController().signal,
    checkAddress: checkAddress ?? allowAnyAddress,
    retryBaseMs: 20,
    renderLimits: { loadMs: 3_000, assetsMs: 1_000, ...renderLimits },
  });
  return {
    job,
    pages: state.pages,
    page: (url: string) => state.pages.find((page) => page.url === url),
    files: (await readdir(path.join(folder, "pages")).catch(() => [])).sort(),
    remove: () => rm(folder, { recursive: true, force: true }),
  };
}
