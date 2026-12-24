import { afterEach, describe, expect, it } from "vitest";
import { runJob, type RunOptions } from "./fixtures/run.js";
import { html, startFixtureSite, type FixtureSite, type Handler } from "./fixtures/site.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  await Promise.all(cleanups.splice(0).map((cleanup) => cleanup()));
});

async function crawl(routes: Record<string, Handler>, options: RunOptions = {}, start = "/") {
  const site: FixtureSite = await startFixtureSite({ "/robots.txt": html("", { status: 404 }), ...routes });
  cleanups.push(site.close);
  const run = await runJob(site.url(start), options);
  cleanups.push(run.remove);
  return { ...run, site, at: (path: string) => run.page(site.url(path)) };
}
const linkTo = (...paths: string[]) => html(`<p>Page</p>${paths.map((p) => `<a href="${p}">${p}</a>`).join(" ")}`);

describe("limits", () => {
  it("stops at maxPages and reports what was not visited", async () => {
    const { job, pages } = await crawl({ "/": linkTo("/a", "/b", "/c", "/d") }, { settings: { maxPages: 3 } });
    expect(job).toMatchObject({ status: "completed", truncated: true, unvisited: 2 });
    expect(pages.filter((p) => p.attempts > 0)).toHaveLength(3);
    expect(pages.filter((p) => p.skipReason === "limit_reached")).toHaveLength(2);
  });

  it("is not truncated when the site has exactly maxPages pages", async () => {
    const { job } = await crawl({ "/": linkTo("/about") }, { settings: { maxPages: 2 } });
    expect(job).toMatchObject({ truncated: false, counts: { done: 2 } });
  });

  it("records pages beyond maxDepth without calling the job truncated", async () => {
    const { job, at } = await crawl({ "/": linkTo("/one"), "/one": linkTo("/two") }, { settings: { maxDepth: 1 } });
    expect(at("/one")?.status).toBe("done");
    expect(at("/two")).toMatchObject({ skipReason: "limit_reached", attempts: 0 });
    expect(job.truncated).toBe(false);
  });
});

describe("robots.txt", () => {
  it("stops the job when the file cannot be read, and keeps the start page", async () => {
    const { job, files } = await crawl({ "/": linkTo("/about"), "/robots.txt": html("", { status: 503 }) });
    expect(job.status).toBe("failed");
    expect(job.error).toContain("robots.txt");
    expect(files).toEqual(["0001-home.pdf"]);
  });

  it("is ignored when respectRobots is off", async () => {
    const routes = { "/": linkTo("/about"), "/robots.txt": html("", { status: 503 }) };
    const { job } = await crawl(routes, { settings: { respectRobots: false } });
    expect(job).toMatchObject({ status: "completed", counts: { done: 2 } });
  });
});

describe("failures", () => {
  it("retries a server error twice, then carries on", async () => {
    const { job, at } = await crawl({ "/": linkTo("/broken", "/about") });
    expect(at("/broken")).toMatchObject({ status: "failed", httpStatus: 500, attempts: 3 });
    expect(job).toMatchObject({ status: "completed", counts: { done: 2 } });
  });

  it("fails the job when the start page is blocked", async () => {
    const { job, site } = await crawl({ "/": html("No", { status: 403 }) });
    expect(job).toMatchObject({ status: "failed", error: "This site blocked automated access." });
    expect(site.requests.filter((r) => !r.endsWith("favicon.ico"))).toHaveLength(1);
  });

  it("fails the job when the site cannot be reached", async () => {
    const run = await runJob("http://127.0.0.1:1/");
    cleanups.push(run.remove);
    expect(run.job.status).toBe("failed");
    expect(run.pages[0]?.attempts).toBe(3);
  });

  it("does not visit a page again under its own name after a redirect saved it", async () => {
    const { at, site } = await crawl({ "/": linkTo("/redirect", "/plain") }, { settings: { concurrency: 1 } });
    expect(at("/redirect")?.status).toBe("done");
    expect(at("/plain")).toMatchObject({ skipReason: "duplicate", attempts: 0 });
    expect(site.requests.filter((r) => r.endsWith("/plain"))).toHaveLength(1);
  });
});

describe("a start page that redirects", () => {
  it("uses the final host as the site", async () => {
    const toLocalhost: Handler = (request, response) => {
      response.writeHead(302, { location: `http://localhost:${request.headers.host?.split(":")[1]}/cycle-a` }).end();
    };
    const { job, pages } = await crawl({ "/go": toLocalhost, "/cycle-b": linkTo("/cycle-a") }, {}, "/go");
    expect(job.status).toBe("completed");
    expect(pages.filter((p) => p.status === "done").map((p) => new URL(p.finalUrl!).pathname)).toEqual(["/cycle-a", "/cycle-b"]);
    expect(new URL(pages[1]!.url).hostname).toBe("localhost");
  });
});

describe("private addresses", () => {
  // Every fixture is on this machine, so "localhost" stands in for a private address.
  const checkAddress = (url: string) =>
    Promise.resolve(new URL(url).hostname === "localhost" ? "This address is private." : undefined);

  it("are refused after a redirect", async () => {
    const { job, files } = await crawl({}, { checkAddress }, "/leaves-site");
    expect(job).toMatchObject({ status: "failed", error: "This address is private." });
    expect(files).toEqual([]);
  });

  it("are refused as sitemaps", async () => {
    const { job, site } = await crawl(
      {
        "/": linkTo("/about"),
        "/robots.txt": (request, response) =>
          response.end(`Sitemap: http://localhost:${request.headers.host?.split(":")[1]}/sitemap.xml.gz`),
      },
      { checkAddress },
    );
    expect(job.counts.done).toBe(2);
    expect(site.requests.some((r) => r.startsWith("localhost") && r.includes("sitemap"))).toBe(false);
  });

  it("are never requested when given directly", async () => {
    const site = await startFixtureSite();
    cleanups.push(site.close);
    const run = await runJob(site.url("/").replace("127.0.0.1", "localhost"), { checkAddress });
    cleanups.push(run.remove);
    expect(run.job).toMatchObject({ status: "failed", error: "This address is private." });
    expect(site.requests).toEqual([]);
  });
});

describe("cancelling", () => {
  it("stops within 5 seconds and keeps finished PDFs", async () => {
    const cancel = new AbortController();
    let cancelledAt = 0;
    const { job, pages, files } = await crawl(
      { "/": linkTo("/hang", "/hang?2", "/about", "/plain", "/cycle-a") },
      {
        settings: { concurrency: 2 },
        signal: cancel.signal,
        renderLimits: { loadMs: 30_000 },
        onChange: ({ pages }) => {
          if (cancelledAt || pages.filter((p) => p.status === "rendering").length < 2) return;
          cancelledAt = performance.now();
          setTimeout(() => cancel.abort(), 200);
        },
      },
    );
    expect(performance.now() - cancelledAt).toBeLessThan(5_000);
    expect(job.status).toBe("cancelled");
    expect(files).toEqual(["0001-home.pdf"]);
    expect(pages.slice(1).every((p) => p.skipReason === "cancelled")).toBe(true);
  });
});
