import { describe, expect, it } from "vitest";
import { createScope, createTrapDetector, isFileLink, normalizeUrl } from "../src/crawler/url-rules.js";

describe("normalizeUrl", () => {
  it.each([
    ["HTTP://Example.COM:80/A/b", "http://example.com/A/b"],
    ["https://example.com:443", "https://example.com/"],
    ["https://example.com:8443/", "https://example.com:8443/"],
    ["https://example.com/a/", "https://example.com/a/"],
    ["https://example.com/a#part", "https://example.com/a"],
    ["https://example.com/a/../b/./c", "https://example.com/b/c"],
    ["https://example.com/?utm_source=x&UTM_Medium=y&gclid=1&fbclid=2&msclkid=3&mc_cid=4&mc_eid=5", "https://example.com/"],
    ["https://example.com/?b=2&utm_id=9&a=1", "https://example.com/?a=1&b=2"],
    ["https://example.com/?b=1&a=2&a=1", "https://example.com/?a=2&a=1&b=1"],
    ["https://example.com/?page", "https://example.com/?page"],
    ["https://example.com/?q=a%20b+c%2Fd", "https://example.com/?q=a%20b+c%2Fd"],
    ["https://example.com/?%E0%A4%A=1&a=1", "https://example.com/?%E0%A4%A=1&a=1"],
    ["https://example.com/?", "https://example.com/"],
    ["https://example.com/?utmost=1", "https://example.com/?utmost=1"],
  ])("%s", (input, expected) => {
    expect(normalizeUrl(input)).toBe(expected);
    expect(normalizeUrl(expected)).toBe(expected);
  });

  it("resolves against a base", () => {
    expect(normalizeUrl("../c?x=1#y", "https://example.com/a/b/")).toBe("https://example.com/a/c?x=1");
    expect(normalizeUrl("//cdn.example.com/x", "http://example.com/")).toBe("http://cdn.example.com/x");
  });

  it.each(["mailto:a@b.co", "tel:123", "javascript:void(0)", "data:text/html,x", "/relative", "", "https://user:pw@example.com/"])(
    "rejects %j",
    (input) => expect(normalizeUrl(input)).toBeUndefined(),
  );
});

describe("createScope", () => {
  const scope = (settings = {}, site = "https://www.example.com/start") =>
    createScope(site, { includeSubdomains: false, excludePatterns: [], ...settings });

  it("treats www and the bare domain as the same host", () => {
    expect(scope()("https://example.com/")).toBe(true);
    expect(scope({}, "https://example.com/")("https://www.example.com/a")).toBe(true);
    expect(scope()("http://example.com/")).toBe(true);
  });

  it("leaves out other hosts", () => {
    for (const url of ["https://other.com/", "https://notexample.com/", "https://example.com.evil.com/", "https://example.com:8080/"]) {
      expect(scope({ includeSubdomains: true })(url)).toBe(false);
    }
    expect(scope()("https://docs.example.com/")).toBe(false);
  });

  it("includes subdomains when asked", () => {
    expect(scope({ includeSubdomains: true })("https://docs.example.com/")).toBe(true);
  });

  it.each(["/docs", "/docs/"])("matches the path prefix %s on whole segments", (pathPrefix) => {
    const inScope = scope({ pathPrefix });
    expect(inScope("https://example.com/docs")).toBe(true);
    expect(inScope("https://example.com/docs/a")).toBe(true);
    expect(inScope("https://example.com/docs-old")).toBe(false);
    expect(inScope("https://example.com/")).toBe(false);
  });

  it("allows everything under the prefix /", () => {
    expect(scope({ pathPrefix: "/" })("https://example.com/a")).toBe(true);
  });

  it("applies exclude patterns to the path and query", () => {
    const inScope = scope({ excludePatterns: ["/blog/*", "*?print=*", "/a.b"] });
    expect(inScope("https://example.com/blog/post")).toBe(false);
    expect(inScope("https://example.com/blog")).toBe(true);
    expect(inScope("https://example.com/x?print=1")).toBe(false);
    expect(inScope("https://example.com/a.b")).toBe(false);
    expect(inScope("https://example.com/aXb")).toBe(true);
  });
});

describe("isFileLink", () => {
  it.each(["/a.jpg", "/a.JPG?x=1", "/a.zip", "/app.js", "/x.woff2"])("%s is a file", (path) => {
    expect(isFileLink(`https://example.com${path}`)).toBe(true);
  });
  it.each(["/a.pdf", "/a.html", "/", "/jpg", "/v1.2", "/a?file=x.jpg", "/a.jpg/view"])("%s may be a page", (path) => {
    expect(isFileLink(`https://example.com${path}`)).toBe(false);
  });
});

describe("createTrapDetector", () => {
  it("finds very long addresses", () => {
    expect(createTrapDetector()(`https://example.com/${"a".repeat(2_000)}`)).toBeDefined();
  });
  it("allows a segment three times but not four", () => {
    const find = createTrapDetector();
    expect(find("https://example.com/a/b/a/b/a/")).toBeUndefined();
    expect(find("https://example.com/a/b/a/b/a/a")).toBeDefined();
  });
  it("allows 50 query variations of each path", () => {
    const find = createTrapDetector();
    for (let i = 0; i < 50; i++) expect(find(`https://example.com/a?p=${i}`)).toBeUndefined();
    expect(find("https://example.com/a?p=50")).toBeDefined();
    expect(find("https://example.com/a")).toBeUndefined();
    expect(find("https://example.com/b?p=50")).toBeUndefined();
  });
});
