import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { manifestSchema } from "../src/shared/job.js";
import { runJob } from "./fixtures/run.js";
import { startFixtureSite, type FixtureSite } from "./fixtures/site.js";

describe("a whole site", () => {
  let site: FixtureSite;
  let run: Awaited<ReturnType<typeof runJob>>;
  const page = (path: string) => run.page(site.url(path));

  beforeAll(async () => {
    site = await startFixtureSite();
    run = await runJob(site.url("/"));
  }, 90_000);
  afterAll(async () => {
    await site?.close();
    await run?.remove();
  });

  it("saves every reachable page exactly once", () => {
    const saved = run.pages.filter((p) => p.status === "done").map((p) => new URL(p.finalUrl!).pathname);
    expect(saved.filter((path) => path !== "/calendar").sort()).toEqual(
      ["/", "/about", "/article", "/busy-once", "/cycle-a", "/cycle-b", "/file.pdf", "/from-js", "/never-loads", "/only-in-sitemap", "/plain"],
    );
    expect(run.job).toMatchObject({ status: "completed", truncated: false, warnings: [] });
  });

  it("writes the files that the records name, and nothing else", () => {
    const recorded = run.pages.flatMap((p) => p.file ?? []).sort();
    expect(recorded).toEqual(run.files.map((name) => `pages/${name}`));
    expect(run.files[0]).toBe("0001-home.pdf");
    expect(run.files).toHaveLength(run.job.counts.done);
  });

  it("explains every page that was not saved", () => {
    expect(page("/missing")).toMatchObject({ status: "failed", httpStatus: 404, attempts: 1 });
    expect(page("/forbidden")).toMatchObject({ status: "blocked", httpStatus: 403, attempts: 1 });
    expect(page("/data.json")).toMatchObject({ status: "skipped", skipReason: "not_html" });
    expect(page("/photo.jpg")).toMatchObject({ status: "skipped", skipReason: "not_html", attempts: 0 });
    expect(page("/leaves-site")).toMatchObject({ status: "skipped", skipReason: "out_of_scope" });
    expect(page("/redirect-to-private")).toMatchObject({ status: "skipped", skipReason: "robots" });
    const plain = [page("/plain"), page("/redirect")];
    expect(plain.map((p) => p?.status).sort()).toEqual(["done", "skipped"]);
    expect(plain.find((p) => p?.status === "skipped")?.skipReason).toBe("duplicate");
  });

  it("does not visit a disallowed page", () => {
    expect(page("/private/secret")).toMatchObject({ status: "skipped", skipReason: "robots", attempts: 0 });
    // One request comes from following /redirect-to-private, which nothing can foresee.
    expect(site.requests.filter((r) => r.endsWith("/private/secret"))).toHaveLength(1);
  });

  it("waits and tries again after a 429", () => {
    expect(page("/busy-once")).toMatchObject({ status: "done", attempts: 2 });
  });

  it("stops the endless calendar and reports the rest", () => {
    const months = run.pages.filter((p) => p.url.includes("/calendar"));
    expect(months.filter((p) => p.status === "done")).toHaveLength(50);
    const others = months.filter((p) => p.status !== "done");
    expect(others.length).toBeGreaterThan(0);
    expect(others.every((p) => p.skipReason === "crawl_trap")).toBe(true);
  });

  it("keeps counts and records that match the schema", () => {
    const { job, pages } = run;
    expect(manifestSchema.parse(JSON.parse(JSON.stringify({ job, pages }))).pages).toHaveLength(pages.length);
    for (const [status, count] of Object.entries(job.counts)) {
      expect(pages.filter((p) => p.status === status)).toHaveLength(count);
    }
    expect(job.counts.queued + job.counts.rendering).toBe(0);
  });
});
