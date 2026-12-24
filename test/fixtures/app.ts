import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { allowAnyAddress, type AddressCheck } from "../../src/crawler/address.js";
import { buildApp } from "../../src/server/app.js";
import { JobManager } from "../../src/server/job-manager.js";
import { Storage } from "../../src/server/storage.js";
import type { Job } from "../../src/shared/job.js";

export const HOST = "localhost:3000";

export function temporaryFolder(): Promise<string> {
  return mkdtemp(path.join(tmpdir(), "site2pdf-app-"));
}

/** The whole server without a network port. Closing it does not delete the folder. */
export async function openTestApp(jobsFolder: string, checkAddress: AddressCheck = allowAnyAddress, webFolder = "/nonexistent") {
  const allowedHosts = [HOST, "site2pdf.local"];
  const problems: string[] = [];
  const storage = new Storage(jobsFolder);
  const manager = await JobManager.open({
    storage,
    checkAddress,
    onProblem: (message) => problems.push(message),
    crawl: { retryBaseMs: 20, renderLimits: { loadMs: 30_000 } },
  });
  const app = await buildApp({ manager, storage, jobsFolder, allowedHosts, webFolder });

  const call = (method: "GET" | "POST" | "DELETE", url: string, body?: object, headers: Record<string, string> = {}) =>
    app.inject({ method, url, headers: { host: HOST, ...headers }, ...(body && { payload: body }) });
  const job = async (id: string) => (await call("GET", `/api/jobs/${id}`)).json<Job>();

  return {
    allowedHosts,
    app,
    manager,
    problems,
    call,
    job,
    create: async (url: string, settings: object = {}) =>
      (await call("POST", "/api/jobs", { url, settings: { delayMs: 0, ...settings } })).json<Job>(),
    waitFor: async (id: string, test: (job: Job) => boolean) => {
      for (;;) {
        const current = await job(id);
        if (test(current)) return current;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
    },
    close: async () => {
      await manager.close();
      await app.close();
    },
  };
}

export const isFinished = (job: Job) => job.finishedAt !== undefined;
export const removeFolder = (folder: string) => rm(folder, { recursive: true, force: true });
