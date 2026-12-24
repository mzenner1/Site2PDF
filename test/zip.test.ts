import { mkdir, readdir, truncate, writeFile } from "node:fs/promises";
import path from "node:path";
import { once } from "node:events";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createJob, JobState } from "../src/crawler/job-state.js";
import { Storage } from "../src/server/storage.js";
import { openZip, zipFileName } from "../src/server/zip.js";
import { jobSettingsSchema } from "../src/shared/settings.js";
import { removeFolder, temporaryFolder } from "./fixtures/app.js";

let folder: string;
beforeEach(async () => (folder = await temporaryFolder()));
afterEach(() => removeFolder(folder));

const newState = (url: string) => new JobState(createJob(url, jobSettingsSchema.parse({})));

it.runIf(process.platform === "linux")("closes its files when a download is abandoned", async () => {
  const storage = new Storage(folder);
  const state = newState("https://example.com/");
  const jobFolder = storage.folder(state.job.id);
  await mkdir(path.join(jobFolder, "pages"), { recursive: true });
  await writeFile(path.join(jobFolder, "manifest.json"), "{}");
  const file = "pages/0001-big.pdf";
  await writeFile(path.join(jobFolder, file), "");
  await truncate(path.join(jobFolder, file), 50_000_000);
  state.updatePage(state.addPage("https://example.com/big", 1), { status: "done", file });

  const openFiles = async () => (await readdir("/proc/self/fd")).length;
  const before = await openFiles();
  for (let i = 0; i < 5; i++) {
    const { stream } = await openZip(state, storage);
    await once(stream, "data");
    await new Promise((resolve) => setTimeout(resolve, 20));
    stream.destroy();
    await once(stream, "close");
  }
  await expect.poll(openFiles, { timeout: 2_000 }).toBeLessThanOrEqual(before + 1);
});

it.each([
  ["https://www.example.com/a", /^www\.example\.com-\d{4}-\d\d-\d\d\.zip$/],
  ["http://[::1]:80/", /^1-\d{4}-\d\d-\d\d\.zip$/],
])("names the ZIP for %s safely", (url, expected) => {
  expect(zipFileName(newState(url))).toMatch(expected);
});
