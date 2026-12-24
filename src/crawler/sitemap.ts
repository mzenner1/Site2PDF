import { Readable } from "node:stream";
import { createGunzip } from "node:zlib";
import { parser as createParser } from "sax";
import { fetchFile, readUpTo, type FetchOptions } from "./fetch.js";
import { normalizeUrl } from "./url-rules.js";

export const SITEMAP_LIMITS = { files: 50, urls: 50_000, bytesPerFile: 50 * 1024 * 1024, totalMs: 120_000 };

export interface SitemapResult {
  urls: string[];
  /** True if a limit cut the list short. */
  truncated: boolean;
}

/** Reads sitemaps and the sitemaps they list. Missing or broken ones are ignored. */
export async function readSitemaps(
  sources: string[],
  options: FetchOptions,
  limits = SITEMAP_LIMITS,
): Promise<SitemapResult> {
  const urls = new Set<string>();
  const files = new Set(sources.map((source) => normalizeUrl(source)).filter((url) => url !== undefined));
  const deadline = performance.now() + limits.totalMs;
  let read = 0;
  let truncated = false;
  // A Set can grow while it is being looped over, so nested sitemaps are picked up here.
  for (const file of files) {
    if (read >= limits.files || urls.size >= limits.urls || performance.now() > deadline) return { urls: [...urls], truncated: true };
    read++;
    try {
      const complete = await readSitemap(file, options, limits, (kind, url) => {
        if (kind === "sitemap") files.add(url);
        else if (urls.size < limits.urls) urls.add(url);
        else return false;
        return true;
      });
      if (!complete) return { urls: [...urls], truncated: true };
    } catch (error) {
      if (options.signal.aborted) throw error;
      // Entries found before the problem are kept. A file that was too slow may have had more.
      if (error instanceof Error && error.name === "TimeoutError") truncated = true;
    }
  }
  return { urls: [...urls], truncated };
}

type OnEntry = (kind: "url" | "sitemap", url: string) => boolean;

/** Returns false if a limit stopped it early. */
async function readSitemap(
  file: string,
  options: FetchOptions,
  limits: typeof SITEMAP_LIMITS,
  onEntry: OnEntry,
): Promise<boolean> {
  const response = await fetchFile(file, options);
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    return true;
  }
  let bytes = 0;
  let wanted = true;
  const parser = createSitemapParser(file, (kind, url) => (wanted &&= onEntry(kind, url)));
  for await (const chunk of readUpTo(await unzip(response.body), limits.bytesPerFile)) {
    parser.write(chunk);
    bytes += chunk.byteLength;
    if (!wanted) return false;
  }
  return bytes < limits.bytesPerFile;
}

/** Sitemaps may be gzip files whatever their name or headers say, so look at the first two bytes. */
async function unzip(body: AsyncIterable<Uint8Array>): Promise<AsyncIterable<Uint8Array>> {
  const chunks = body[Symbol.asyncIterator]();
  const first = await chunks.next();
  const whole = (async function* () {
    try {
      if (first.done) return;
      yield first.value;
      for (let next = await chunks.next(); !next.done; next = await chunks.next()) yield next.value;
    } finally {
      await chunks.return?.();
    }
  })();
  const zipped = !first.done && first.value[0] === 0x1f && first.value[1] === 0x8b;
  if (!zipped) return whole;
  const source = Readable.from(whole);
  const gunzip = createGunzip();
  source.on("error", (error) => gunzip.destroy(error));
  gunzip.on("close", () => source.destroy());
  return source.pipe(gunzip);
}

function createSitemapParser(base: string, onEntry: OnEntry) {
  const parser = createParser(false, { lowercase: true, position: false, maxTagDepth: 50 });
  let text = "";
  const collect = (part: string) => {
    if (parser.tag?.name === "loc" && text.length < 10_000) text += part;
  };
  parser.ontext = collect;
  parser.oncdata = collect;
  parser.onopentag = (tag) => {
    if (tag.name === "loc") text = "";
  };
  parser.onclosetag = (name) => {
    if (name !== "loc") return;
    const parent = parser.tags.findLast((tag) => tag.name !== "loc")?.name;
    const url = normalizeUrl(text.trim(), base);
    if (url && text.trim() && (parent === "url" || parent === "sitemap")) onEntry(parent, url);
  };
  // Many real sitemaps are slightly malformed. Carry on and take what can be read.
  parser.onerror = () => void parser.resume();
  return parser;
}
