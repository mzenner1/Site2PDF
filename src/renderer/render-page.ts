import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { BrowserContext, Download, Page, Response } from "playwright";
import type { SkipReason } from "../shared/job.js";
import type { RenderSettings } from "../shared/settings.js";
import { VIEWPORT, whileConnected } from "./browser.js";
import { fetchOriginal, FileTooLargeError, saveDownload } from "./original-pdf.js";
import { cleanOverlays, extractDetails, scrollThrough, waitForAssets } from "./prepare.js";
import { describeError, isChallengePage, problemFromStatus, type PageProblem } from "./response.js";
import { withTimeout } from "./timeout.js";

export const DEFAULT_LIMITS = {
  totalMs: 90_000,
  loadMs: 30_000,
  scrollMs: 10_000,
  scrollPixels: 30_000,
  assetsMs: 5_000,
  originalPdfBytes: 100 * 1024 * 1024,
};
export type RenderLimits = typeof DEFAULT_LIMITS;

export interface RenderRequest {
  url: string;
  /** Where the finished PDF goes. Must be a path the app generated, never one built from a URL. */
  file: string;
  settings: RenderSettings;
  /** Asked where the browser ended up, before anything is saved. Returns a reason to leave the page out. */
  accept?: (finalUrl: string) => Promise<Refusal | undefined>;
  limits?: Partial<RenderLimits>;
}

export interface Skipped {
  kind: "skipped";
  reason: SkipReason;
  error: string;
}

export type Refusal = Skipped | PageProblem;

interface Visit {
  finalUrl?: string;
  httpStatus?: number;
  warnings: string[];
}

export type RenderResult = Visit &
  (
    | { kind: "saved"; title: string; links: string[]; bytes: number }
    | Skipped
    | PageProblem
  );

type Outcome = { kind: "saved"; title: string; links: string[] } | Skipped | PageProblem;

const NOT_HTML: Skipped = { kind: "skipped", reason: "not_html", error: "This address is not a web page or PDF." };

/** Visits a URL once: loads it, reads its links, and saves its PDF. Never throws for a bad page. */
export async function renderPage(context: BrowserContext, request: RenderRequest): Promise<RenderResult> {
  const limits = { ...DEFAULT_LIMITS, ...request.limits };
  const partial = `${request.file}.partial`;
  const visit: Visit = { warnings: [] };
  const opening = context.newPage();
  try {
    await mkdir(path.dirname(request.file), { recursive: true });
    const work = opening.then((page) => visitPage(page, request, partial, limits, visit));
    const outcome = await withTimeout(whileConnected(context.browser(), work), limits.totalMs, "The page");
    if (outcome.kind !== "saved") return { ...visit, ...outcome };
    const { size } = await stat(partial);
    await rename(partial, request.file);
    return { ...visit, ...outcome, bytes: size };
  } catch (error) {
    const retryable = !(error instanceof FileTooLargeError);
    return { ...visit, kind: "failed", error: describeError(error), retryable };
  } finally {
    // Closing the page also aborts whatever is still running in it.
    const closing = opening.then((page) => page.close());
    await withTimeout(whileConnected(context.browser(), closing), 5_000, "Closing the page").catch(() => undefined);
    await rm(partial, { force: true });
  }
}

async function visitPage(
  page: Page,
  { url, settings, accept }: RenderRequest,
  partial: string,
  limits: RenderLimits,
  visit: Visit,
): Promise<Outcome> {
  const navigation = watchNavigation(page);
  page.on("dialog", (dialog) => void dialog.dismiss().catch(() => undefined));
  page.on("popup", (popup) => void popup.close().catch(() => undefined));

  const download = await load(page, url, navigation, limits, visit);
  if (download) {
    recordArrival(visit, download.url(), navigation.response);
    const refusal = await accept?.(download.url());
    if (refusal) return refusal;
    const isPdf = await saveDownload(download, partial, limits.originalPdfBytes);
    return isPdf ? { kind: "saved", title: "", links: [] } : NOT_HTML;
  }

  // Some pages send the browser elsewhere from a script after loading. Follow that, within reason.
  for (let hops = 0; ; hops++) {
    const { response } = navigation;
    recordArrival(visit, page.url(), response);
    const refusal = await accept?.(page.url());
    if (refusal) return refusal;

    if (isPdfResponse(response)) {
      const isPdf = await fetchOriginal(page, partial, limits.originalPdfBytes, limits.loadMs);
      return isPdf ? { kind: "saved", title: "", links: [] } : NOT_HTML;
    }
    const problem = await checkPage(page, response);
    if (problem) return problem;

    const details = await prepare(page, settings, limits, visit);
    if (navigation.response !== response) {
      if (hops >= 3) return { kind: "failed", error: "The page keeps redirecting.", retryable: false };
      visit.warnings.length = 0;
      await page.waitForLoadState("load", { timeout: limits.loadMs });
      continue;
    }
    if (details instanceof Error) throw details;

    await writePdf(page, partial, settings);
    return { kind: "saved", ...details };
  }
}

function recordArrival(visit: Visit, url: string, response: Response | undefined): void {
  visit.finalUrl = url;
  if (response) visit.httpStatus = response.status();
}

interface Navigation {
  /** The latest document response in the main frame, after HTTP redirects. */
  response: Response | undefined;
  download: Promise<Download>;
}

function watchNavigation(page: Page): Navigation {
  const navigation: Navigation = {
    response: undefined,
    download: new Promise((resolve) => page.once("download", resolve)),
  };
  page.on("response", (response) => {
    const request = response.request();
    if (!request.isNavigationRequest() || request.frame() !== page.mainFrame()) return;
    if (response.status() >= 300 && response.status() < 400) return;
    navigation.response = response;
  });
  return navigation;
}

/** Opens the URL. Returns the download if Chromium treated it as a file instead of a page. */
async function load(
  page: Page,
  url: string,
  navigation: Navigation,
  limits: RenderLimits,
  visit: Visit,
): Promise<Download | undefined> {
  try {
    await page.goto(url, { waitUntil: "load", timeout: limits.loadMs });
    return undefined;
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    if (/Download is starting|ERR_ABORTED/.test(message)) {
      const download = await withTimeout(navigation.download, 2_000, "Download").catch(() => undefined);
      if (download) return download;
    }
    const timedOut = error instanceof Error && error.name === "TimeoutError";
    if (!timedOut || !navigation.response || !(await hasContent(page))) throw error;
    visit.warnings.push("The page did not finish loading, so some content may be missing.");
    await withTimeout(page.evaluate(() => window.stop()), 2_000, "Stopping the page");
    return undefined;
  }
}

async function hasContent(page: Page): Promise<boolean> {
  const check = page.evaluate(() => (document.body?.childElementCount ?? 0) > 0 || !!document.body?.innerText.trim());
  return withTimeout(check, 2_000, "Reading the page").catch(() => false);
}

function isPdfResponse(response: Response | undefined): boolean {
  return response?.ok() === true && /^application\/(x-)?pdf\b/i.test(response.headers()["content-type"] ?? "");
}

async function checkPage(page: Page, response: Response | undefined): Promise<Outcome | undefined> {
  // A script redirect can interrupt this check. The caller notices the new page and checks again.
  const challenged = await isChallengePage(page, response).catch(() => false);
  if (challenged) {
    return { kind: "blocked", error: "This site showed a CAPTCHA or bot check.", retryable: false };
  }
  const problem = response && problemFromStatus(response.status(), response.headers()["retry-after"]);
  if (problem) return problem;
  const type = await withTimeout(page.evaluate(() => document.contentType), 5_000, "Reading the page").catch(
    () => "text/html",
  );
  return /^(text\/html|application\/xhtml\+xml)$/.test(type) ? undefined : NOT_HTML;
}

/** Steps 3 to 7 of SPEC 5.2. Returns the error instead of throwing if links could not be read. */
async function prepare(
  page: Page,
  settings: RenderSettings,
  limits: RenderLimits,
  visit: Visit,
): Promise<{ title: string; links: string[] } | Error> {
  await page.emulateMedia({ media: settings.mediaType });
  await optional(visit, "Lazy content may be missing", async () => {
    const reachedEnd = await scrollThrough(page, { ms: limits.scrollMs, pixels: limits.scrollPixels });
    if (!reachedEnd) visit.warnings.push("The page is very long, so images near the end may be missing.");
  });
  await optional(visit, "Fonts or images may be missing", async () => {
    const loaded = await waitForAssets(page, limits.assetsMs);
    if (!loaded) visit.warnings.push("Some fonts or images were still loading.");
  });
  const details = await extractDetails(page).catch((error: unknown) =>
    error instanceof Error ? error : new Error(String(error)),
  );
  if (settings.cleanOverlays) {
    await optional(visit, "Banners or fixed headers may cover content", async () => {
      // Printing re-lays the page out at the paper's width. Match it first, so that the elements we
      // unpin are the ones that are pinned in the PDF, not the ones pinned on a desktop screen.
      await page.setViewportSize({ width: printWidth(settings), height: VIEWPORT.height });
      await cleanOverlays(page);
      await waitForAssets(page, 1_000);
    });
  }
  return details;
}

async function optional(visit: Visit, consequence: string, step: () => Promise<void>): Promise<void> {
  try {
    await step();
  } catch (error) {
    visit.warnings.push(`${consequence}: ${describeError(error)}`);
  }
}

const MARGIN_MM = 10;
const PAPER_MM = { Letter: { short: 215.9, long: 279.4 }, A4: { short: 210, long: 297 } };

/** Width of the printable area in CSS pixels (96 per inch). */
function printWidth({ paperSize, orientation }: RenderSettings): number {
  const paper = PAPER_MM[paperSize];
  const width = orientation === "portrait" ? paper.short : paper.long;
  return Math.floor(((width - 2 * MARGIN_MM) / 25.4) * 96);
}

async function writePdf(page: Page, file: string, settings: RenderSettings): Promise<void> {
  const margin = `${MARGIN_MM}mm`;
  await page.pdf({
    path: file,
    format: settings.paperSize,
    landscape: settings.orientation === "landscape",
    printBackground: true,
    preferCSSPageSize: false,
    margin: { top: margin, right: margin, bottom: margin, left: margin },
  });
}
