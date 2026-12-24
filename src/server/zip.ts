import { createReadStream, type ReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import { makeZip, predictLength } from "client-zip";
import type { JobState } from "../crawler/job-state.js";
import type { Storage } from "./storage.js";

/** Builds the ZIP while it is being sent. Only one PDF is open at a time. */
export async function openZip(state: JobState, storage: Storage): Promise<{ stream: Readable; length: bigint }> {
  const { job, pages } = state;
  const saved = pages.flatMap(({ file }) => (file ? [{ name: file, path: storage.pageFile(job.id, file) }] : []));
  const files = [{ name: "manifest.json", path: path.join(storage.folder(job.id), "manifest.json") }, ...saved];

  // Known sizes let the browser show progress, and keep to a format that every unzip tool reads.
  const entries: { name: string; path: string; size: number; lastModified: Date }[] = [];
  for (const file of files) {
    const { size, mtime } = await stat(file.path);
    entries.push({ ...file, size, lastModified: mtime });
  }
  let current: ReadStream | undefined;
  const contents = (function* () {
    for (const { path, ...entry } of entries) {
      current = createReadStream(path);
      yield { ...entry, input: current };
    }
  })();
  const length = predictLength(entries.map(({ name, size }) => ({ name, size })));
  const stream = Readable.fromWeb(makeZip(contents) as Parameters<typeof Readable.fromWeb>[0]);
  // An abandoned download would otherwise leave its current PDF open.
  stream.on("close", () => current?.destroy());
  return { stream, length };
}

/** "example.com-2026-01-31.zip" */
export function zipFileName({ job }: JobState): string {
  const host = new URL(job.startUrl).hostname.replace(/[^a-z0-9.-]+/g, "-").replace(/^[.-]+|[.-]+$/g, "");
  return `${host.slice(0, 100) || "site"}-${job.createdAt.slice(0, 10)}.zip`;
}
