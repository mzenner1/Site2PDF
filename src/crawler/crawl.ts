import { mkdir, rename } from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { BrowserPool } from "../renderer/browser-pool.js";
import { renderPage, type Refusal, type RenderLimits, type RenderResult } from "../renderer/render-page.js";
import { describeError } from "../renderer/response.js";
import { withTimeout } from "../renderer/timeout.js";
import type { PageRecord } from "../shared/job.js";
import { refusePrivateAddresses, type AddressCheck } from "./address.js";
import { Claims } from "./claims.js";
import { pageFileName } from "./files.js";
import { Frontier } from "./frontier.js";
import type { JobState } from "./job-state.js";
import { Pace } from "./pace.js";
import { RobotsCache, RobotsUnavailableError } from "./robots.js";
import { readSitemaps } from "./sitemap.js";
import { createScope, normalizeUrl, type ScopeCheck } from "./url-rules.js";

const MAX_ATTEMPTS = 3;

export interface CrawlOptions {
  state: JobState;
  /** The job's folder. PDFs go into its "pages" folder. */
  folder: string;
  /** Aborting cancels the job. */
  signal: AbortSignal;
  /** Refuses private addresses unless told otherwise. */
  checkAddress?: AddressCheck;
  /** First wait before trying something again. It doubles each time. */
  retryBaseMs?: number;
  renderLimits?: Partial<RenderLimits>;
}

/** Abort with this reason when the app is closing, rather than the user cancelling. */
export class JobInterrupted extends Error {}

/** Runs a job to its end and records the outcome in `state`. Never throws. */
export async function crawlSite(options: CrawlOptions): Promise<void> {
  const { state, signal } = options;
  state.updateJob({ status: "running", startedAt: new Date().toISOString() });
  const crawl = new Crawl(options);
  let stopped: string | undefined;
  try {
    await crawl.run();
  } catch (error) {
    if (!signal.aborted) stopped = describeError(error);
  } finally {
    await crawl.close();
  }

  const finishedAt = new Date().toISOString();
  if (signal.aborted || stopped) {
    const interrupted = signal.reason instanceof JobInterrupted;
    state.skipUnfinished(
      interrupted ? "The app closed before this page was saved." : stopped && "The job stopped before this page was visited.",
    );
    const status = interrupted ? "interrupted" : signal.aborted ? "cancelled" : "failed";
    state.updateJob({ finishedAt, status, error: stopped });
  } else if (state.job.counts.done > 0) {
    state.updateJob({ finishedAt, status: "completed" });
  } else {
    state.updateJob({ finishedAt, status: "failed", error: state.pages[0]?.error ?? "No pages could be saved." });
  }
}

class Crawl {
  private readonly state: JobState;
  private readonly signal: AbortSignal;
  private readonly retryBaseMs: number;
  private readonly pagesFolder: string;
  private readonly checkAddress: AddressCheck;
  private readonly browsers = new BrowserPool();
  private readonly claims = new Claims();
  private readonly pace: Pace;
  private readonly frontier: Frontier;
  private readonly active = new Set<Promise<void>>();
  private readonly closeBrowsers = () => void this.browsers.close();
  private robots: RobotsCache | undefined;
  /** Unknown until the start page has loaded, because it may redirect to another host. */
  private inScope: ScopeCheck | undefined;
  private visits = 0;
  private saved = 0;

  constructor(private readonly options: CrawlOptions) {
    const { settings } = options.state.job;
    this.state = options.state;
    this.signal = options.signal;
    this.checkAddress = options.checkAddress ?? refusePrivateAddresses;
    this.retryBaseMs = options.retryBaseMs ?? 2_000;
    this.pagesFolder = path.join(options.folder, "pages");
    this.pace = new Pace(settings.delayMs, this.retryBaseMs, this.signal);
    this.frontier = new Frontier(this.state, settings.maxDepth);
    // Closing the browser is what interrupts pages that are being rendered.
    this.signal.addEventListener("abort", this.closeBrowsers, { once: true });
  }

  async run(): Promise<void> {
    this.signal.throwIfAborted();
    await mkdir(this.pagesFolder, { recursive: true });
    const startUrl = normalizeUrl(this.state.job.startUrl);
    if (!startUrl) throw new Error("The start address is not valid.");

    const start = this.frontier.addStart(startUrl);
    this.visits++;
    const links = await this.visit(start);
    this.signal.throwIfAborted();
    // Without a response there is no site to crawl, and a site that blocks us should be left alone.
    if (start.httpStatus === undefined || start.status === "blocked") return;

    const siteUrl = normalizeUrl(start.finalUrl ?? startUrl) ?? startUrl;
    // It may have redirected to a private address. The start page's record already says so.
    if (await this.checkNetwork(siteUrl)) return;
    this.inScope = createScope(siteUrl, this.state.job.settings);
    const sitemapUrls = await this.readSiteFiles(siteUrl);
    this.addLinks(links, 1);
    this.addLinks(sitemapUrls, 1);
    await this.visitAll();
    this.recordUnvisited();
  }

  async close(): Promise<void> {
    this.signal.removeEventListener("abort", this.closeBrowsers);
    // Cancelling must finish within 5 seconds, even if the browser does not respond.
    const closing = Promise.all([this.browsers.close(), Promise.allSettled(this.active)]);
    await withTimeout(closing, 4_500, "Closing the browser").catch(() => undefined);
  }

  /** Reads robots.txt and the sitemaps. Returns the sitemap URLs. */
  private async readSiteFiles(siteUrl: string): Promise<string[]> {
    const { respectRobots } = this.state.job.settings;
    const fetchOptions = { userAgent: await this.browsers.userAgent(), signal: this.signal, checkAddress: this.checkAddress };
    this.robots = new RobotsCache({ ...fetchOptions, retryBaseMs: this.retryBaseMs });
    let listed: string[] = [];
    try {
      const rules = await this.robots.get(siteUrl);
      listed = rules.sitemaps;
      if (respectRobots) this.pace.slowDownTo(rules.crawlDelayMs);
    } catch (error) {
      if (respectRobots || !(error instanceof RobotsUnavailableError)) throw error;
    }
    const sources = listed.length > 0 ? listed : [new URL("/sitemap.xml", siteUrl).href];
    const { urls, truncated } = await readSitemaps(sources, fetchOptions);
    if (truncated) this.state.warn("The site's sitemap is too large or too slow to read in full, so some pages may be missing.");
    return urls;
  }

  private addLinks(links: string[], depth: number): void {
    if (!this.inScope) return;
    for (const link of links) this.frontier.add(link, depth, this.inScope);
  }

  private async visitAll(): Promise<void> {
    const { concurrency, maxPages } = this.state.job.settings;
    for (;;) {
      this.signal.throwIfAborted();
      while (this.active.size < concurrency && this.visits < maxPages) {
        const page = this.frontier.take();
        if (!page) break;
        this.visits++;
        const visit = this.visitAndFollow(page).finally(() => this.active.delete(visit));
        this.active.add(visit);
      }
      if (this.active.size === 0) return;
      await Promise.race(this.active);
    }
  }

  private async visitAndFollow(page: PageRecord): Promise<void> {
    const refusal = this.claims.has(page.url) ? DUPLICATE : await this.checkRobots(page.url);
    if (refusal) {
      // Never requested, so it does not use up the page limit.
      this.visits--;
      this.refuse(page, refusal);
      return;
    }
    this.addLinks(await this.visit(page), page.depth + 1);
  }

  /** Loads one page, trying again when that may help. Returns its links. */
  private async visit(page: PageRecord): Promise<string[]> {
    const claimed = [page.url];
    const refusal = this.claims.claim(page.url, page.id) ? await this.checkNetwork(page.url) : DUPLICATE;
    if (refusal) {
      this.refuse(page, refusal);
      return [];
    }
    const accept = async (finalUrl: string): Promise<Refusal | undefined> => {
      const url = normalizeUrl(finalUrl);
      if (!url) return OUT_OF_SCOPE;
      if (url === page.url) return undefined;
      if (this.inScope && !this.inScope(url)) return OUT_OF_SCOPE;
      const refusal = (await this.checkNetwork(url)) ?? (await this.checkRobots(url));
      if (refusal) return refusal;
      if (!this.claims.claim(url, page.id)) return DUPLICATE;
      claimed.push(url);
      return undefined;
    };

    for (let attempt = 1; ; attempt++) {
      await this.pace.turn();
      this.state.updatePage(page, { status: "rendering", attempts: attempt });
      const result = await this.render(page, accept);
      // Cancelling interrupts the page, which looks like a failure. It is not one.
      if (this.signal.aborted && result.kind !== "saved") return [];

      const throttled = result.httpStatus === 429 || result.httpStatus === 503;
      if (result.kind === "failed" && throttled) this.pace.pause(result.retryAfterMs);
      else if (result.kind === "saved") this.pace.succeeded();
      if (result.kind === "failed" && result.retryable && attempt < MAX_ATTEMPTS) {
        // A slowdown already holds back every page, including this one.
        if (!throttled) await sleep(this.retryBaseMs * 2 ** (attempt - 1), undefined, { signal: this.signal });
        continue;
      }
      if (result.kind !== "saved") for (const url of claimed) this.claims.release(url, page.id);
      // Keep the page's own address, so that it is never visited twice.
      this.claims.claim(page.url, page.id);
      return this.record(page, result);
    }
  }

  private async render(
    page: PageRecord,
    accept: (finalUrl: string) => Promise<Refusal | undefined>,
  ): Promise<RenderResult> {
    try {
      return await this.browsers.use((context) =>
        renderPage(context, {
          url: page.url,
          file: this.temporaryFile(page),
          settings: this.state.job.settings,
          accept,
          ...(this.options.renderLimits && { limits: this.options.renderLimits }),
        }),
      );
    } catch (error) {
      // The browser itself could not start.
      return { kind: "failed", error: describeError(error), retryable: true, warnings: [] };
    }
  }

  private temporaryFile(page: PageRecord): string {
    return path.join(this.pagesFolder, `.page-${page.id}`);
  }

  private async record(page: PageRecord, result: RenderResult): Promise<string[]> {
    const { finalUrl, httpStatus, warnings } = result;
    const visit = { finalUrl, httpStatus, warnings };
    if (result.kind === "saved") {
      const name = pageFileName(++this.saved, normalizeUrl(finalUrl ?? page.url) ?? page.url);
      await rename(this.temporaryFile(page), path.join(this.pagesFolder, name));
      const { title, bytes } = result;
      this.state.updatePage(page, { ...visit, status: "done", title, bytes, file: `pages/${name}` });
      return result.links;
    }
    this.state.updatePage(page, visit);
    this.refuse(page, result);
    return [];
  }

  private refuse(page: PageRecord, refusal: Refusal): void {
    if (refusal.kind === "skipped") this.state.skipPage(page, refusal.reason, refusal.error);
    else this.state.updatePage(page, { status: refusal.kind, error: refusal.error });
  }

  private async checkNetwork(url: string): Promise<Refusal | undefined> {
    const error = await this.checkAddress(url);
    return error === undefined ? undefined : { kind: "failed", error, retryable: false };
  }

  private async checkRobots(url: string): Promise<Refusal | undefined> {
    if (!this.state.job.settings.respectRobots || !this.robots) return undefined;
    try {
      const rules = await this.robots.get(url);
      this.pace.slowDownTo(rules.crawlDelayMs);
      return rules.isAllowed(url) ? undefined : ROBOTS;
    } catch (error) {
      if (!(error instanceof RobotsUnavailableError)) throw error;
      // The main host was already read, so this is another one, such as a subdomain.
      return { kind: "skipped", reason: "robots", error: `The crawl rules of ${new URL(url).host} could not be read.` };
    }
  }

  /** Accounts for what is left in the queue when the page limit ends the crawl. */
  private recordUnvisited(): void {
    const { maxPages } = this.state.job.settings;
    let unvisited = 0;
    for (let page = this.frontier.take(); page; page = this.frontier.take()) {
      if (this.claims.has(page.url)) this.refuse(page, DUPLICATE);
      else if (this.state.job.settings.respectRobots && this.robots?.isKnownDisallowed(page.url)) {
        this.refuse(page, ROBOTS);
      } else {
        this.state.skipPage(page, "limit_reached", `The job reached its limit of ${maxPages} pages.`);
        unvisited++;
      }
    }
    if (unvisited > 0) this.state.updateJob({ truncated: true, unvisited });
  }
}

const DUPLICATE: Refusal = { kind: "skipped", reason: "duplicate", error: "This address leads to a page that is already covered." };
const OUT_OF_SCOPE: Refusal = { kind: "skipped", reason: "out_of_scope", error: "This page redirects outside the part of the site being saved." };
const ROBOTS: Refusal = { kind: "skipped", reason: "robots", error: "The site's robots.txt asks crawlers not to visit this page." };
