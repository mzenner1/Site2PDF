import { randomUUID } from "node:crypto";
import { mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import type { Manifest, PageRecord } from "../src/shared/job.js";
import { jobSettingsSchema } from "../src/shared/settings.js";
import { isFinished, openTestApp, removeFolder, temporaryFolder } from "./fixtures/app.js";
import { html, startFixtureSite, type FixtureSite } from "./fixtures/site.js";

let site: FixtureSite;
let folder: string;
let server: Awaited<ReturnType<typeof openTestApp>>;

beforeEach(async () => {
  site = await startFixtureSite({
    "/robots.txt": html("", { status: 404 }),
    // One quick page and one that never answers, so the job stays active until it is stopped.
    "/stuck": html(`<title>Stuck</title><a href="/hang">Hang</a>`),
  });
  folder = await temporaryFolder();
  server = await openTestApp(folder);
});
afterEach(async () => {
  await server.close();
  await site.close();
  await removeFolder(folder);
});

const readManifest = async (id: string) =>
  JSON.parse(await readFile(path.join(folder, id, "manifest.json"), "utf8")) as Manifest;
const stuck = async () => {
  const { id } = await server.create(site.url("/stuck"));
  return server.waitFor(id, (job) => job.counts.done === 1 && job.counts.rendering === 1);
};

it("runs one job at a time, and blocks the ZIP and deleting while a job is active", async () => {
  const first = await stuck();
  const second = await server.create(site.url("/about"), { maxPages: 1 });
  expect((await server.job(second.id)).status).toBe("queued");
  for (const { id } of [first, second]) {
    expect((await server.call("GET", `/api/jobs/${id}/zip`)).statusCode).toBe(409);
    expect((await server.call("DELETE", `/api/jobs/${id}`)).statusCode).toBe(409);
  }

  const started = performance.now();
  const cancelled = (await server.call("POST", `/api/jobs/${first.id}/cancel`)).json<{ status: string }>();
  expect(performance.now() - started).toBeLessThan(5_000);
  expect(cancelled.status).toBe("cancelled");
  // The answer comes after the final save, so the ZIP is ready at once.
  expect((await server.call("GET", `/api/jobs/${first.id}/zip`)).statusCode).toBe(200);
  expect((await readManifest(first.id)).job.status).toBe("cancelled");
  expect((await server.waitFor(second.id, isFinished)).status).toBe("completed");
});

it("cancels a job that has not started", async () => {
  await stuck();
  const { id } = await server.create(site.url("/about"));
  await server.call("POST", `/api/jobs/${id}/cancel`);
  expect((await readManifest(id)).job).toMatchObject({ status: "cancelled", counts: { done: 0 } });
});

it("marks jobs interrupted when the app closes, and keeps their PDFs after a restart", async () => {
  const running = await stuck();
  const waiting = await server.create(site.url("/about"));
  await server.close();
  server = await openTestApp(folder);

  expect((await server.job(waiting.id)).status).toBe("interrupted");
  expect(await server.job(running.id)).toMatchObject({ status: "interrupted", counts: { done: 1, skipped: 1, rendering: 0 } });
  expect((await server.call("GET", `/api/jobs/${running.id}/pages/1/pdf`)).statusCode).toBe(200);
  expect((await server.call("GET", `/api/jobs/${running.id}/zip`)).statusCode).toBe(200);
});

it("repairs a job after a crash, including a PDF the manifest missed", async () => {
  const id = randomUUID();
  const page = (number: number, route: string, changes: Partial<PageRecord>): PageRecord => ({
    id: number, url: `https://example.com${route}`, depth: 0, status: "queued", warnings: [], attempts: 0, ...changes,
  });
  const manifest: Manifest = {
    job: {
      id, startUrl: "https://example.com/", settings: jobSettingsSchema.parse({}), status: "running", warnings: [],
      truncated: false, unvisited: 0, createdAt: "2026-01-01T00:00:00.000Z",
      counts: { queued: 1, rendering: 1, done: 1, skipped: 0, blocked: 0, failed: 0 },
    },
    pages: [
      page(1, "/", { status: "done", file: "pages/0001-home.pdf", bytes: 5 }),
      page(2, "/late", { status: "rendering", attempts: 1 }),
      page(3, "/never", {}),
    ],
  };
  await mkdir(path.join(folder, id, "pages"), { recursive: true });
  await writeFile(path.join(folder, id, "manifest.json"), JSON.stringify(manifest));
  for (const name of ["0001-home.pdf", "0002-late.pdf", ".page-3"]) await writeFile(path.join(folder, id, "pages", name), "%PDF-");
  await server.close();
  server = await openTestApp(folder);

  expect(await server.job(id)).toMatchObject({ status: "interrupted", counts: { done: 2, skipped: 1, queued: 0, rendering: 0 } });
  const saved = await readManifest(id);
  expect(saved.job.status).toBe("interrupted");
  expect(saved.pages[1]).toMatchObject({ status: "done", file: "pages/0002-late.pdf", bytes: 5 });
  expect(saved.pages[2]).toMatchObject({ status: "skipped", skipReason: "cancelled" });
});

it("reports damaged jobs, ignores other folders, and does not serve edited paths", async () => {
  const { id } = await server.waitFor((await server.create(site.url("/about"), { maxPages: 1 })).id, isFinished);
  await server.close();
  const manifest = await readManifest(id);
  manifest.pages[0]!.file = "pages/../../../secret.pdf";
  await writeFile(path.join(folder, id, "manifest.json"), JSON.stringify(manifest));
  await writeFile(path.join(folder, "secret.pdf"), "secret");
  const damaged = randomUUID();
  await mkdir(path.join(folder, damaged));
  await writeFile(path.join(folder, damaged, "manifest.json"), "{");
  await mkdir(path.join(folder, "notes"));
  server = await openTestApp(folder);

  expect(server.problems).toHaveLength(1);
  expect(server.problems[0]).toContain(damaged);
  expect(server.manager.list().map((job) => job.id)).toEqual([id]);
  const response = await server.call("GET", `/api/jobs/${id}/pages/1/pdf`);
  expect(response.statusCode).toBe(500);
  expect(response.body).not.toContain("secret");
  expect(await readdir(folder)).toContain(damaged);
});

it("reports a missing PDF instead of sending an incomplete ZIP", async () => {
  const { id } = await server.waitFor((await server.create(site.url("/about"), { maxPages: 1 })).id, isFinished);
  await server.manager.requireInactive(id, "");
  const file = path.join(folder, id, "pages", "0001-about.pdf");
  await rename(file, `${file}.moved`);
  const response = await server.call("GET", `/api/jobs/${id}/zip`);
  expect(response.statusCode).toBe(500);
});
