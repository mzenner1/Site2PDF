import path from "node:path";
import { parseArgs } from "node:util";
import { mkdir } from "node:fs/promises";
import { z } from "zod";
import { crawlSite } from "../src/crawler/crawl.js";
import { createJob, JobState } from "../src/crawler/job-state.js";
import { readConfig } from "../src/server/config.js";
import { ManifestWriter } from "../src/crawler/manifest.js";
import { jobSettingsSchema } from "../src/shared/settings.js";
import { parseStartUrl } from "../src/shared/url.js";

const USAGE = `Usage: npm run crawl -- <url> [options]
  --max-pages <n>     default 200
  --max-depth <n>     default 10
  --concurrency <n>   default 3
  --delay <ms>        default 500
  --subdomains        include subdomains
  --path <prefix>     only pages under this path, such as /docs
  --exclude <glob>    leave out matching paths; can be repeated
  --paper <size>      Letter or A4
  --landscape
  --media <type>      screen or print
  --keep-overlays     leave cookie banners and fixed headers alone
  --ignore-robots     only for sites you own or may crawl
Press Ctrl+C to cancel. Finished PDFs are kept.`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      "max-pages": { type: "string" },
      "max-depth": { type: "string" },
      concurrency: { type: "string" },
      delay: { type: "string" },
      subdomains: { type: "boolean" },
      path: { type: "string" },
      exclude: { type: "string", multiple: true },
      paper: { type: "string" },
      landscape: { type: "boolean" },
      media: { type: "string" },
      "keep-overlays": { type: "boolean" },
      "ignore-robots": { type: "boolean" },
    },
  });
  const [input] = positionals;
  if (!input) throw new Error(USAGE);
  const number = (value: string | undefined) => (value === undefined ? undefined : Number(value));
  const settings = jobSettingsSchema.safeParse({
    maxPages: number(values["max-pages"]),
    maxDepth: number(values["max-depth"]),
    concurrency: number(values.concurrency),
    delayMs: number(values.delay),
    includeSubdomains: values.subdomains,
    pathPrefix: values.path,
    excludePatterns: values.exclude,
    paperSize: values.paper,
    orientation: values.landscape ? "landscape" : undefined,
    mediaType: values.media,
    cleanOverlays: !values["keep-overlays"],
    respectRobots: !values["ignore-robots"],
  });
  if (!settings.success) throw new Error(z.prettifyError(settings.error));

  const { jobsFolder, checkAddress } = readConfig();
  const job = createJob(parseStartUrl(input).href, settings.data);
  const folder = path.join(jobsFolder, job.id);
  await mkdir(folder, { recursive: true });

  const cancel = new AbortController();
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, () => cancel.abort());
  const manifest = new ManifestWriter(folder, () => ({ job, pages: state.pages }));
  const state: JobState = new JobState(job, manifest.schedule);
  const progress = setInterval(() => {
    console.log(`${job.counts.done} saved, ${state.pages.length} found so far`);
  }, 2_000);
  try {
    await crawlSite({ state, folder, signal: cancel.signal, checkAddress });
  } finally {
    clearInterval(progress);
    await manifest.close();
  }

  for (const page of state.pages) {
    if (page.status === "blocked" || page.status === "failed") console.log(`${page.status}: ${page.url} - ${page.error}`);
  }
  const skipped = new Map<string, number>();
  for (const { skipReason } of state.pages) if (skipReason) skipped.set(skipReason, (skipped.get(skipReason) ?? 0) + 1);
  const { done, blocked, failed } = job.counts;
  console.log(`\nJob ${job.status}. ${done} saved, ${blocked} blocked, ${failed} failed, ${job.counts.skipped} skipped`);
  for (const [reason, count] of skipped) console.log(`  skipped, ${reason}: ${count}`);
  if (job.error) console.log(`Error: ${job.error}`);
  for (const warning of job.warnings) console.log(`Warning: ${warning}`);
  if (job.truncated) console.log(`Stopped at the ${job.settings.maxPages}-page limit. ${job.unvisited} known pages were not saved.`);
  console.log(folder);
  if (job.status === "failed") process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
