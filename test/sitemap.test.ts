import { gzipSync } from "node:zlib";
import { afterEach, expect, it } from "vitest";
import { readSitemaps, SITEMAP_LIMITS } from "../src/crawler/sitemap.js";
import { allowAnyAddress } from "../src/crawler/address.js";
import { startFixtureSite, type FixtureSite } from "./fixtures/site.js";

let site: FixtureSite;
afterEach(() => site.close());

async function read(files: Record<string, string | Buffer>, limits = {}) {
  site = await startFixtureSite(
    Object.fromEntries(Object.entries(files).map(([path, body]) => [path, (_request, response) => response.end(body)])),
  );
  const options = { userAgent: "test", signal: new AbortController().signal, checkAddress: allowAnyAddress };
  return readSitemaps([site.url("/s.xml")], options, { ...SITEMAP_LIMITS, ...limits });
}
const urlset = (...urls: string[]) => `<urlset>${urls.map((u) => `<url><loc>${u}</loc></url>`).join("")}</urlset>`;

it("reads entities, CDATA, white space, and ignores image addresses", async () => {
  const { urls } = await read({
    "/s.xml": `<?xml version="1.0"?><urlset xmlns:image="x">
      <url><loc> https://example.com/?a=1&amp;b=2 </loc><image:image><image:loc>https://example.com/i</image:loc></image:image></url>
      <url><loc><![CDATA[https://example.com/c]]></loc></url></urlset>`,
  });
  expect(urls).toEqual(["https://example.com/?a=1&b=2", "https://example.com/c"]);
});

it("follows an index, including gzip files and one that lists itself", async () => {
  const { urls, truncated } = await read({
    "/s.xml": `<sitemapindex><sitemap><loc>/s.xml</loc></sitemap><sitemap><loc>/a.gz</loc></sitemap><sitemap><loc>/gone.xml</loc></sitemap></sitemapindex>`,
    "/a.gz": gzipSync(urlset("https://example.com/a")),
  });
  expect(urls).toEqual(["https://example.com/a"]);
  expect(truncated).toBe(false);
});

it("keeps what it can from broken files", async () => {
  const { urls } = await read({ "/s.xml": `<urlset><url><loc>https://example.com/a</loc></wrong><url><loc>https://exam` });
  expect(urls).toEqual(["https://example.com/a"]);
});

it("survives a damaged gzip file", async () => {
  const whole = gzipSync(urlset("https://example.com/a"));
  const { urls } = await read({ "/s.xml": whole.subarray(0, 20) });
  expect(urls).toEqual([]);
});

it.each([
  ["urls", { urls: 2 }, 2],
  ["bytes", { bytesPerFile: 60 }, 1],
])("reports reaching the limit on %s", async (_name, limits, count) => {
  const body = urlset("https://example.com/a", "https://example.com/b", "https://example.com/c");
  const { urls, truncated } = await read({ "/s.xml": body }, limits);
  expect(urls).toHaveLength(count);
  expect(truncated).toBe(true);
});

it("reports a sitemap that stops halfway, and keeps what arrived", async () => {
  site = await startFixtureSite({
    "/s.xml": (_request, response) => void response.write("<urlset><url><loc>https://example.com/a</loc></url>"),
  });
  const signal = new AbortController().signal;
  const options = { userAgent: "test", signal, checkAddress: allowAnyAddress, timeoutMs: 300 };
  expect(await readSitemaps([site.url("/s.xml")], options)).toEqual({ urls: ["https://example.com/a"], truncated: true });
});

it("reports reaching the limit on files", async () => {
  const index = `<sitemapindex><sitemap><loc>/a.xml</loc></sitemap></sitemapindex>`;
  const { truncated } = await read({ "/s.xml": index, "/a.xml": urlset("https://example.com/a") }, { files: 1 });
  expect(truncated).toBe(true);
});
