import type { AddressCheck } from "../crawler/address.js";
import { crawlSite, JobInterrupted, type CrawlOptions } from "../crawler/crawl.js";
import { createJob, JobState } from "../crawler/job-state.js";
import { ManifestWriter } from "../crawler/manifest.js";
import type { Job } from "../shared/job.js";
import type { JobSettings } from "../shared/settings.js";
import { ApiError } from "./errors.js";
import { markInterrupted, type Storage } from "./storage.js";

export interface JobManagerOptions {
  storage: Storage;
  checkAddress: AddressCheck;
  onProblem: (message: string) => void;
  /** Shorter waits for tests. */
  crawl?: Pick<CrawlOptions, "retryBaseMs" | "renderLimits">;
}

interface Entry {
  state: JobState;
  /** Only for jobs of this session that have not finished. */
  manifest?: ManifestWriter;
}

interface RunningJob {
  id: string;
  cancel: AbortController;
  finished: Promise<void>;
}

/** Owns all jobs. Runs one at a time, oldest first. */
export class JobManager {
  private readonly entries = new Map<string, Entry>();
  private readonly queue: string[] = [];
  private running: RunningJob | undefined;
  private closing = false;

  private constructor(private readonly options: JobManagerOptions) {}

  static async open(options: JobManagerOptions): Promise<JobManager> {
    const manager = new JobManager(options);
    for (const state of await options.storage.loadAll(options.onProblem)) manager.entries.set(state.job.id, { state });
    return manager;
  }

  async create(startUrl: string, settings: JobSettings): Promise<Job> {
    if (this.closing) throw new ApiError(503, "closing", "The app is closing.");
    const refusal = await this.options.checkAddress(startUrl);
    if (refusal) throw new ApiError(400, "private_address", refusal);

    const job = createJob(startUrl, settings);
    await this.options.storage.create(job.id);
    const folder = this.options.storage.folder(job.id);
    const manifest = new ManifestWriter(folder, () => ({ job, pages: state.pages }));
    const state: JobState = new JobState(job, manifest.schedule);
    manifest.schedule();
    this.entries.set(job.id, { state, manifest });
    this.queue.push(job.id);
    this.startNext();
    return job;
  }

  list(): Job[] {
    const jobs = [...this.entries.values()].map(({ state }) => state.job);
    return jobs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  get(id: string): JobState {
    return this.entry(id).state;
  }

  /** Resolves once the job has stopped. Does nothing to a job that already has. */
  async cancel(id: string): Promise<Job> {
    const entry = this.entry(id);
    const position = this.queue.indexOf(id);
    if (position >= 0) {
      this.queue.splice(position, 1);
      entry.state.updateJob({ status: "cancelled", finishedAt: new Date().toISOString() });
      await this.saveFinal(entry);
    } else if (this.running?.id === id) {
      this.running.cancel.abort();
      await this.running.finished;
    }
    return entry.state.job;
  }

  async delete(id: string): Promise<void> {
    await this.requireInactive(id, "Cancel the job before deleting it.");
    this.entries.delete(id);
    await this.options.storage.delete(id);
  }

  async requireInactive(id: string, message: string): Promise<JobState> {
    const entry = this.entry(id);
    // A job counts as finished a moment before its last save. Wait for that instead of refusing.
    if (entry.state.job.finishedAt !== undefined && this.running?.id === id) await this.running.finished;
    if (entry.manifest) throw new ApiError(409, "job_active", message);
    return entry.state;
  }

  /** Stops everything. Unfinished jobs become "interrupted". */
  async close(): Promise<void> {
    this.closing = true;
    this.running?.cancel.abort(new JobInterrupted());
    await this.running?.finished;
    for (const id of this.queue.splice(0)) {
      const entry = this.entry(id);
      markInterrupted(entry.state, new Date().toISOString());
      await this.saveFinal(entry);
    }
  }

  private entry(id: string): Entry {
    const entry = this.entries.get(id);
    if (!entry) throw new ApiError(404, "job_not_found", "This job does not exist.");
    return entry;
  }

  private startNext(): void {
    if (this.running || this.closing) return;
    const id = this.queue.shift();
    if (id === undefined) return;
    const cancel = new AbortController();
    const finished = this.run(this.entry(id), cancel.signal).then(() => {
      this.running = undefined;
      this.startNext();
    });
    this.running = { id, cancel, finished };
  }

  private async run(entry: Entry, signal: AbortSignal): Promise<void> {
    const { storage, checkAddress, crawl } = this.options;
    const { state } = entry;
    await crawlSite({ ...crawl, state, folder: storage.folder(state.job.id), signal, checkAddress });
    await this.saveFinal(entry);
  }

  private async saveFinal(entry: Entry): Promise<void> {
    try {
      await entry.manifest?.close();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.options.onProblem(`The results of job ${entry.state.job.id} could not be saved: ${reason}`);
    }
    delete entry.manifest;
  }
}
