import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { refusePrivateAddresses } from "../src/crawler/address.js";
import type { Job, Manifest, PageRecord } from "../src/shared/job.js";
import { isFinished, openTestApp, removeFolder, temporaryFolder } from "./fixtures/app.js";
import { html, startFixtureSite, type FixtureSite } from "./fixtures/site.js";

let site: FixtureSite;
let folder: string;
let server: Awaited<ReturnType<typeof openTestApp>>;
let finished: Job;

beforeAll(async () => {
  site = await startFixtureSite({
    "/small": html(`<title><b>Small</b></title><a href="/about">About</a> <a href="/missing">Missing</a> <a href="/file.pdf">PDF</a>`),
  });
  folder = await temporaryFolder();
  server = await openTestApp(folder);
  const job = await server.create(site.url("/small"), { maxDepth: 1 });
  finished = await server.waitFor(job.id, isFinished);
}, 60_000);
afterAll(async () => {
  await server?.close();
  await site?.close();
  await removeFolder(folder);
});

const errorCode = (response: { json: () => unknown }) => (response.json() as { error: { code: string } }).error.code;

describe("creating a job", () => {
  it.each([
    [{}, "invalid_request"],
    [{ url: "" }, "invalid_request"],
    [{ url: "ftp://example.com" }, "invalid_url"],
    [{ url: "https://user:pw@example.com" }, "invalid_url"],
    [{ url: "example.com", settings: { maxPages: 0 } }, "invalid_request"],
    [{ url: "example.com", settings: { maxPages: 5_001 } }, "invalid_request"],
    [{ url: "example.com", settings: { pathPrefix: "docs" } }, "invalid_request"],
    [{ url: "example.com", settings: { typo: 1 } }, "invalid_request"],
  ])("rejects %j", async (body, code) => {
    const response = await server.call("POST", "/api/jobs", body);
    expect(response.statusCode).toBe(400);
    expect(errorCode(response)).toBe(code);
  });

  it("rejects broken JSON in the usual error format", async () => {
    const response = await server.app.inject({
      method: "POST", url: "/api/jobs", payload: "{", headers: { host: "localhost:3000", "content-type": "application/json" },
    });
    expect(response.statusCode).toBe(400);
    expect(errorCode(response)).toBe("invalid_request");
  });

  it("refuses a private address by default", async () => {
    const strictFolder = await temporaryFolder();
    const strict = await openTestApp(strictFolder, refusePrivateAddresses);
    const response = await strict.call("POST", "/api/jobs", { url: site.url("/") });
    expect(response.statusCode).toBe(400);
    expect(errorCode(response)).toBe("private_address");
    expect(readdirSync(strictFolder)).toEqual([]);
    await strict.close();
    await removeFolder(strictFolder);
  });
});

describe("a finished job", () => {
  const url = (rest = "") => `/api/jobs/${finished.id}${rest}`;
  const pages = async (query = "") => (await server.call("GET", url(`/pages${query}`))).json<{ total: number; pages: PageRecord[] }>();

  it("is listed with its counts and default settings", async () => {
    const { jobs } = (await server.call("GET", "/api/jobs")).json<{ jobs: Job[] }>();
    expect(jobs.map((job) => job.id)).toContain(finished.id);
    expect(finished).toMatchObject({ status: "completed", counts: { done: 4, failed: 1 }, settings: { paperSize: "Letter" } });
  });

  it("lists pages with a filter, offset, and limit", async () => {
    expect((await pages()).total).toBe(finished.counts.done + finished.counts.failed + finished.counts.skipped);
    const done = await pages("?status=done&offset=1&limit=1");
    expect(done.total).toBe(4);
    expect(done.pages).toHaveLength(1);
    for (const query of ["?limit=501", "?limit=0", "?offset=-1", "?status=odd"]) {
      expect((await server.call("GET", url(`/pages${query}`))).statusCode).toBe(400);
    }
  });

  it("serves one PDF", async () => {
    const [first] = (await pages("?status=done")).pages;
    const response = await server.call("GET", url(`/pages/${first!.id}/pdf`));
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("application/pdf");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect(response.rawPayload).toHaveLength(first!.bytes!);
  });

  it("answers 404 for pages without a PDF, and 400 for bad IDs", async () => {
    const [failed] = (await pages("?status=failed")).pages;
    expect((await server.call("GET", url(`/pages/${failed!.id}/pdf`))).statusCode).toBe(404);
    expect((await server.call("GET", url("/pages/9999/pdf"))).statusCode).toBe(404);
    expect((await server.call("GET", url("/pages/..%2Fx/pdf"))).statusCode).toBe(400);
    expect((await server.call("GET", "/api/jobs/..%2F..%2Fetc")).statusCode).toBe(400);
    expect((await server.call("GET", "/api/jobs/00000000-0000-4000-8000-000000000000")).statusCode).toBe(404);
  });

  it("offers a ZIP that a separate tool accepts and that matches the manifest", async () => {
    const response = await server.call("GET", url("/zip"));
    expect(response.headers["content-disposition"]).toMatch(/^attachment; filename="127\.0\.0\.1-\d{4}-\d\d-\d\d\.zip"$/);
    expect(Number(response.headers["content-length"])).toBe(response.rawPayload.length);
    const file = path.join(folder, "download.zip");
    await writeFile(file, response.rawPayload);
    const python = (code: string) => execFileSync("python3", ["-I", "-c", code, file], { encoding: "utf8" });
    const names = python("import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None; print('\\n'.join(z.namelist()))").trim().split("\n");
    const manifest = JSON.parse(python("import sys,zipfile; print(zipfile.ZipFile(sys.argv[1]).read('manifest.json').decode())")) as Manifest;
    expect(manifest.job).toEqual(finished);
    expect(names.sort()).toEqual(["manifest.json", ...manifest.pages.flatMap((page) => page.file ?? [])].sort());
  });

  it("does nothing when cancelled", async () => {
    expect((await server.call("POST", url("/cancel"))).json<Job>().status).toBe("completed");
  });
});

describe("callers", () => {
  const status = async (headers: Record<string, string>) => (await server.call("GET", "/api/jobs", undefined, headers)).statusCode;

  it("accepts the app's own addresses", async () => {
    expect(await status({})).toBe(200);
    expect(await status({ origin: "http://localhost:3000" })).toBe(200);
    expect(await status({ host: "site2pdf.local", origin: "http://site2pdf.local" })).toBe(200);
  });

  it("refuses other hosts and origins", async () => {
    expect(await status({ host: "evil.com" })).toBe(403);
    expect(await status({ host: "localhost:9999" })).toBe(403);
    expect(await status({ origin: "https://evil.com" })).toBe(403);
    expect(await status({ origin: "null" })).toBe(403);
    expect(await status({ origin: "http://site2pdf.local" })).toBe(403);
  });

  it("does not enable CORS", async () => {
    const response = await server.call("GET", "/api/jobs", undefined, { origin: "http://localhost:3000" });
    expect(response.headers["access-control-allow-origin"]).toBeUndefined();
  });

  it("answers unknown addresses in the usual error format", async () => {
    const response = await server.call("GET", "/api/nothing");
    expect(response.statusCode).toBe(404);
    expect(errorCode(response)).toBe("not_found");
  });
});

it("deletes a job and its files", async () => {
  const job = await server.waitFor((await server.create(site.url("/about"), { maxPages: 1 })).id, isFinished);
  expect(existsSync(path.join(folder, job.id))).toBe(true);
  const response = await server.call("DELETE", `/api/jobs/${job.id}`);
  expect(response.statusCode).toBe(204);
  expect(existsSync(path.join(folder, job.id))).toBe(false);
  expect((await server.call("GET", `/api/jobs/${job.id}`)).statusCode).toBe(404);
  expect(await readFile(path.join(folder, finished.id, "manifest.json"), "utf8")).toContain(finished.id);
});
