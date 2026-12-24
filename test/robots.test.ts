import { afterEach, describe, expect, it } from "vitest";
import { parseRobots, RobotsCache, RobotsUnavailableError } from "../src/crawler/robots.js";
import { allowAnyAddress } from "../src/crawler/address.js";
import { startFixtureSite, type FixtureSite, type Handler } from "./fixtures/site.js";

const parse = (text: string) => parseRobots("https://example.com/robots.txt", text);
const url = (path: string) => `https://example.com${path}`;

describe("parseRobots", () => {
  it("prefers our own group to *", () => {
    const rules = parse("User-agent: *\nDisallow: /\nCrawl-delay: 9\n\nUser-agent: sitetopdf\nDisallow: /b\nCrawl-delay: 2");
    expect(rules.isAllowed(url("/a"))).toBe(true);
    expect(rules.isAllowed(url("/b"))).toBe(false);
    expect(rules.crawlDelayMs).toBe(2_000);
  });

  it("falls back to * and ignores groups for others", () => {
    const rules = parse("User-agent: OtherBot\nDisallow: /\n\nUser-agent: *\nDisallow: /x");
    expect(rules.isAllowed(url("/"))).toBe(true);
    expect(rules.isAllowed(url("/x/y"))).toBe(false);
  });

  it("lets the longest rule win and supports wildcards", () => {
    const rules = parse("User-agent: *\nDisallow: /a\nAllow: /a/open\nDisallow: /*.php$");
    expect(rules.isAllowed(url("/a/closed"))).toBe(false);
    expect(rules.isAllowed(url("/a/open"))).toBe(true);
    expect(rules.isAllowed(url("/x.php"))).toBe(false);
    expect(rules.isAllowed(url("/x.php?a"))).toBe(true);
  });

  it("allows everything when empty or unreadable", () => {
    expect(parse("").isAllowed(url("/"))).toBe(true);
    expect(parse("<html>Not found</html>").isAllowed(url("/"))).toBe(true);
    expect(parse("User-agent: *\nCrawl-delay: soon").crawlDelayMs).toBe(0);
  });

  it("lists sitemaps", () => {
    expect(parse("Sitemap: https://example.com/s.xml").sitemaps).toEqual(["https://example.com/s.xml"]);
  });
});

describe("RobotsCache", () => {
  let site: FixtureSite;
  afterEach(() => site.close());

  async function open(handler: Handler) {
    site = await startFixtureSite({ "/robots.txt": handler });
    return new RobotsCache({ userAgent: "test", signal: new AbortController().signal, checkAddress: allowAnyAddress, retryBaseMs: 1 });
  }

  it.each([404, 403])("treats %i as no rules", async (status) => {
    const cache = await open((_request, response) => response.writeHead(status).end("User-agent: *\nDisallow: /"));
    expect((await cache.get(site.url("/"))).isAllowed(site.url("/a"))).toBe(true);
  });

  it("retries a server error, then gives up", async () => {
    const cache = await open((_request, response) => response.writeHead(500).end());
    await expect(cache.get(site.url("/"))).rejects.toThrow(RobotsUnavailableError);
    expect(site.requests).toHaveLength(3);
  });

  it("recovers if a retry works, and reads the file once", async () => {
    let calls = 0;
    const cache = await open((_request, response) => {
      response.writeHead(++calls === 1 ? 503 : 200).end("User-agent: *\nDisallow: /b");
    });
    const [rules] = await Promise.all([cache.get(site.url("/")), cache.get(site.url("/a"))]);
    expect(rules.isAllowed(site.url("/b"))).toBe(false);
    expect(cache.isKnownDisallowed(site.url("/b"))).toBe(true);
    expect(site.requests).toHaveLength(2);
  });
});
