import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { pageFileName } from "../crawler/files.js";
import { JobState } from "../crawler/job-state.js";
import { manifestSchema } from "../shared/job.js";

const PAGE_FILE = /^pages\/(\d+)-[a-z0-9-]+\.pdf$/;

/** Where each job lives on disk. Every path is built from a checked ID or a generated name. */
export class Storage {
  constructor(private readonly root: string) {}

  folder(jobId: string): string {
    return path.join(this.root, z.uuid().parse(jobId));
  }

  /** The full path of a saved PDF. `file` comes from a manifest, which could have been edited. */
  pageFile(jobId: string, file: string): string {
    if (!PAGE_FILE.test(file)) throw new Error(`Unexpected file name in job ${jobId}.`);
    return path.join(this.folder(jobId), file);
  }

  async create(jobId: string): Promise<void> {
    await mkdir(this.folder(jobId), { recursive: true });
  }

  async delete(jobId: string): Promise<void> {
    await rm(this.folder(jobId), { recursive: true, force: true });
  }

  /** Reads earlier jobs. Folders that cannot be read are reported and left alone. */
  async loadAll(onProblem: (message: string) => void): Promise<JobState[]> {
    await mkdir(this.root, { recursive: true });
    const jobs: JobState[] = [];
    for (const entry of await readdir(this.root, { withFileTypes: true })) {
      if (!entry.isDirectory() || !z.uuid().safeParse(entry.name).success) continue;
      try {
        jobs.push(await this.load(entry.name));
      } catch (error) {
        const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
        onProblem(`Job ${entry.name} could not be read: ${reason}`);
      }
    }
    return jobs;
  }

  private async load(jobId: string): Promise<JobState> {
    const file = path.join(this.folder(jobId), "manifest.json");
    const { job, pages } = manifestSchema.parse(JSON.parse(await readFile(file, "utf8")));
    if (job.id !== jobId) throw new Error("The manifest belongs to another job.");
    const state = new JobState(job, undefined, pages);
    if (job.status === "queued" || job.status === "running") {
      const lastSaved = (await stat(file)).mtime.toISOString();
      await this.recoverPages(state);
      markInterrupted(state, lastSaved);
      await writeFile(`${file}.partial`, JSON.stringify({ job, pages }, null, 2));
      await rename(`${file}.partial`, file);
    }
    return state;
  }

  /** The manifest can be a moment behind, so PDFs may exist that it does not mention yet. */
  private async recoverPages(state: JobState): Promise<void> {
    const folder = path.join(this.folder(state.job.id), "pages");
    const recorded = new Set(state.pages.map((page) => page.file));
    for (const name of await readdir(folder).catch(() => [])) {
      const file = `pages/${name}`;
      if (recorded.has(file)) continue;
      const sequence = Number(PAGE_FILE.exec(file)?.[1]);
      const page = state.pages.find(
        ({ status, url }) => (status === "rendering" || status === "queued") && pageFileName(sequence, url) === name,
      );
      if (!page) continue;
      const { size } = await stat(path.join(folder, name));
      state.updatePage(page, { status: "done", file, bytes: size });
    }
  }
}

export function markInterrupted(state: JobState, finishedAt: string): void {
  state.skipUnfinished("The app closed before this page was saved.");
  state.updateJob({ status: "interrupted", finishedAt });
}
