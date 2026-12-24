import { setTimeout as sleep } from "node:timers/promises";
import robotsParser from "robots-parser";
import { fetchFile, readUpTo, type FetchOptions } from "./fetch.js";

const ROBOTS_NAME = "SiteToPDF";
const MAX_BYTES = 1024 * 1024;

export class RobotsUnavailableError extends Error {
  constructor(host: string) {
    super(
      `The crawl rules (robots.txt) of ${host} could not be read, so the job stopped. ` +
        `Try again later, or turn off "respect robots.txt" if this is your own site.`,
    );
  }
}

export interface RobotsRules {
  isAllowed(url: string): boolean;
  crawlDelayMs: number;
  sitemaps: string[];
}

export function parseRobots(robotsUrl: string, text: string): RobotsRules {
  const robots = robotsParser(robotsUrl, text);
  const delay = robots.getCrawlDelay(ROBOTS_NAME) ?? 0;
  return {
    isAllowed: (url) => robots.isAllowed(url, ROBOTS_NAME) !== false,
    crawlDelayMs: Number.isFinite(delay) && delay > 0 ? delay * 1000 : 0,
    sitemaps: robots.getSitemaps(),
  };
}

export interface RobotsOptions extends FetchOptions {
  retryBaseMs: number;
}

/** Rules apply to one origin only, so www, subdomains, and http each have their own file. */
export class RobotsCache {
  private readonly loading = new Map<string, Promise<RobotsRules>>();
  private readonly loaded = new Map<string, RobotsRules>();

  constructor(private readonly options: RobotsOptions) {}

  /** Throws RobotsUnavailableError when the site's rules cannot be known. */
  async get(url: string): Promise<RobotsRules> {
    const { origin } = new URL(url);
    let rules = this.loading.get(origin);
    if (!rules) {
      rules = this.load(origin);
      this.loading.set(origin, rules);
    }
    return rules;
  }

  /** Like get(), but only answers from files already read. */
  isKnownDisallowed(url: string): boolean {
    return this.loaded.get(new URL(url).origin)?.isAllowed(url) === false;
  }

  private async load(origin: string): Promise<RobotsRules> {
    const robotsUrl = `${origin}/robots.txt`;
    for (let attempt = 1; ; attempt++) {
      const text = await this.read(robotsUrl);
      if (text !== undefined) {
        const rules = parseRobots(robotsUrl, text);
        this.loaded.set(origin, rules);
        return rules;
      }
      if (attempt === 3) throw new RobotsUnavailableError(new URL(origin).host);
      await sleep(this.options.retryBaseMs * 2 ** (attempt - 1), undefined, { signal: this.options.signal });
    }
  }

  /** The file's text, "" when there are no rules, or undefined when it should be tried again. */
  private async read(robotsUrl: string): Promise<string | undefined> {
    try {
      const response = await fetchFile(robotsUrl, this.options);
      if (!response.ok || !response.body) {
        await response.body?.cancel();
        return response.status >= 500 ? undefined : "";
      }
      const chunks: Uint8Array[] = [];
      for await (const chunk of readUpTo(response.body, MAX_BYTES)) chunks.push(chunk);
      return new TextDecoder().decode(Buffer.concat(chunks));
    } catch (error) {
      if (this.options.signal.aborted) throw error;
      return undefined;
    }
  }
}
