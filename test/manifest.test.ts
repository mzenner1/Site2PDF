import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createJob, JobState } from "../src/crawler/job-state.js";
import { ManifestWriter } from "../src/crawler/manifest.js";
import { manifestSchema } from "../src/shared/job.js";
import { jobSettingsSchema } from "../src/shared/settings.js";

let folder: string;
beforeEach(async () => (folder = await mkdtemp(path.join(tmpdir(), "site2pdf-manifest-"))));
afterEach(() => rm(folder, { recursive: true, force: true }));

function setup(target: string) {
  const job = createJob("https://example.com/", jobSettingsSchema.parse({}));
  let reads = 0;
  const writer = new ManifestWriter(target, () => {
    reads++;
    return { job, pages: state.pages };
  });
  const state: JobState = new JobState(job, writer.schedule);
  return { state, writer, reads: () => reads };
}

it("joins many changes into few writes and always saves the last state", async () => {
  const { state, writer, reads } = setup(folder);
  for (let i = 0; i < 500; i++) state.addPage(`https://example.com/${i}`, 1);
  await writer.close();
  expect(reads()).toBe(1);
  const saved = manifestSchema.parse(JSON.parse(await readFile(path.join(folder, "manifest.json"), "utf8")));
  expect(saved.pages).toHaveLength(500);
  expect(await readdir(folder)).toEqual(["manifest.json"]);
});

it("reports a failure to save the final state", async () => {
  const { writer } = setup(path.join(folder, "missing"));
  await expect(writer.close()).rejects.toThrow();
});
