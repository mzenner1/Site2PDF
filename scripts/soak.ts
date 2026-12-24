import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { allowAnyAddress } from "../src/crawler/address.js";
import { crawlSite } from "../src/crawler/crawl.js";
import { createJob, JobState } from "../src/crawler/job-state.js";
import { jobSettingsSchema } from "../src/shared/settings.js";
import { html, startFixtureSite, type Handler } from "../test/fixtures/site.js";

/**
 * Crawls a local site with many pages and reports memory along the way. Linux only.
 * Usage: npm run soak -- [pages]
 */
const total = Number(process.argv[2] ?? 500);

const text = "<p>The quick brown fox jumps over the lazy dog.</p>".repeat(20);
const routes: Record<string, Handler> = { "/robots.txt": html("", { status: 404 }), "/sitemap.xml": html("", { status: 404 }) };
for (let i = 0; i < total; i++) {
  // Each page links to ten more, like a site with categories. The images differ, because Chromium
  // loads one address for one page at a time.
  const links = Array.from({ length: 10 }, (_, n) => i * 10 + n + 1).filter((n) => n < total);
  routes[i === 0 ? "/" : `/p/${i}`] = html(
    `<title>Page ${i}</title><h1>Page ${i}</h1><img src="/slow-image.svg?page=${i}" width="400" height="200">` +
      `${links.map((n) => `<a href="/p/${n}">${n}</a> `).join("")}${text}`,
  );
}

/** Memory in MB of this process, and of the browsers it started. */
async function memory(): Promise<{ app: number; browser: number }> {
  const parents = new Map<number, number>();
  for (const name of await readdir("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    const status = await readFile(`/proc/${name}/stat`, "utf8").catch(() => "");
    const parent = Number(status.slice(status.lastIndexOf(")") + 2).split(" ")[1]);
    if (parent) parents.set(Number(name), parent);
  }
  const isOurs = (pid: number | undefined): boolean => pid !== undefined && (pid === process.pid || isOurs(parents.get(pid)));
  let browser = 0;
  for (const pid of parents.keys()) {
    if (pid === process.pid || !isOurs(pid)) continue;
    // Pss shares common memory out between processes, so the sum is honest.
    const rollup = await readFile(`/proc/${pid}/smaps_rollup`, "utf8").catch(() => "");
    browser += Number(/^Pss:\s+(\d+)/m.exec(rollup)?.[1] ?? 0) / 1024;
  }
  return { app: Math.round(process.memoryUsage().rss / 1024 ** 2), browser: Math.round(browser) };
}

const site = await startFixtureSite(routes);
const folder = await mkdtemp(path.join(tmpdir(), "site2pdf-soak-"));
const settings = jobSettingsSchema.parse({ maxPages: Math.min(total, 5_000), concurrency: 8, delayMs: 0 });
const state = new JobState(createJob(site.url("/"), settings));
const started = performance.now();
const elapsed = () => `${Math.round((performance.now() - started) / 1000)} s`;

let finished = false;
const crawl = crawlSite({ state, folder, signal: new AbortController().signal, checkAddress: allowAnyAddress }).finally(
  () => (finished = true),
);
console.log("pages  app MB  browser MB  time");
let next = 0;
while (!finished) {
  const { done } = state.job.counts;
  if (done >= next) {
    const { app, browser } = await memory();
    console.log(`${String(done).padStart(5)}  ${String(app).padStart(6)}  ${String(browser).padStart(10)}  ${elapsed()}`);
    next = done + total / 20;
  }
  await new Promise((resolve) => setTimeout(resolve, 100));
}
await crawl;

const files = await readdir(path.join(folder, "pages"));
const retried = state.pages.filter((page) => page.attempts > 1).length;
const { job } = state;
console.log(`Job ${job.status} in ${elapsed()}: ${job.counts.done} saved, ${files.length} files, ${job.counts.failed} failed, ${retried} retried`);
const { browser } = await memory();
console.log(`Browser memory after the job: ${browser} MB`);
await site.close();
await rm(folder, { recursive: true, force: true });
if (job.counts.done !== total || files.length !== total) process.exitCode = 1;
