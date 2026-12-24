import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { inflateSync } from "node:zlib";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { openBrowser, type BrowserSession } from "../src/renderer/browser.js";
import { cleanOverlays } from "../src/renderer/prepare.js";
import { renderPage, type RenderLimits } from "../src/renderer/render-page.js";
import { renderSettingsSchema } from "../src/shared/settings.js";
import { startFixtureSite, TINY_PDF, type FixtureSite } from "./fixtures/site.js";

let site: FixtureSite;
let session: BrowserSession;
let folder: string;
let count = 0;

beforeAll(async () => {
  [site, session, folder] = await Promise.all([
    startFixtureSite(),
    openBrowser(),
    mkdtemp(path.join(tmpdir(), "site2pdf-test-")),
  ]);
});

afterAll(async () => {
  await session?.close();
  await site?.close();
  await rm(folder, { recursive: true, force: true });
});

async function render(route: string, limits: Partial<RenderLimits> = {}, browser = session) {
  const file = path.join(folder, `${++count}.pdf`);
  const settings = renderSettingsSchema.parse({});
  const result = await renderPage(browser.context, { url: site.url(route), file, settings, limits });
  return { result, file };
}

/** The text of every compressed stream in a PDF that Chromium made. */
function drawingCommands(pdf: Buffer): string {
  let text = "";
  for (let at = pdf.indexOf("stream\n"); at >= 0; at = pdf.indexOf("stream\n", at + 1)) {
    if (pdf.subarray(at - 3, at).toString() === "end") continue;
    try {
      text += inflateSync(pdf.subarray(at + 7, pdf.indexOf("endstream", at))).toString("latin1") + "\n";
    } catch {
      // Not compressed, or not a drawing.
    }
  }
  return text;
}

describe("renderPage", () => {
  it("saves a page and reads its title and links after JavaScript ran", async () => {
    const { result, file } = await render("/article");
    expect(result).toMatchObject({ kind: "saved", title: "Fixture article", httpStatus: 200, warnings: [] });
    if (result.kind !== "saved") return;
    expect(result.links).toEqual([
      site.url("/from-js"),
      site.url("/about#team"),
      site.url("/file.pdf"),
      "https://example.com/",
    ]);
    const pdf = await readFile(file);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    expect(pdf.byteLength).toBe(result.bytes);
  });

  it("puts JavaScript content and lazy images into the PDF, but not the cookie banner", async () => {
    const { file } = await render("/article");
    const pdf = await readFile(file);
    // The link that a script added becomes a link in the PDF.
    expect(pdf.includes(`(${site.url("/from-js")})`)).toBe(true);
    const drawing = drawingCommands(pdf);
    // toContain would print the whole PDF when it fails.
    expect(drawing.includes("0 .502 0 rg"), "the lazy image, a green box").toBe(true);
    expect(drawing.includes("0 0 .502 rg"), "the navy header").toBe(true);
    expect(/\.8627 \.07\d+ \.23\d+ rg/.test(drawing), "the crimson cookie banner").toBe(false);
  });

  it.each(["/redirect", "/script-redirect"])("follows %s to the final page", async (route) => {
    const { result } = await render(route);
    expect(result).toMatchObject({ kind: "saved", title: "Plain", finalUrl: site.url("/plain"), warnings: [] });
  });

  it("keeps a page that never finishes loading, with a warning", async () => {
    const { result } = await render("/never-loads", { loadMs: 1_000, assetsMs: 500 });
    expect(result).toMatchObject({ kind: "saved", title: "Never loads" });
    expect(result.warnings[0]).toContain("did not finish loading");
  });

  it("does not wait for hidden images", async () => {
    const { result } = await render("/hidden-image", { loadMs: 2_000, assetsMs: 500 });
    expect(result).toMatchObject({ kind: "saved", title: "Hidden image", warnings: [] });
  });

  it.each(["/hang", "/frozen"])("gives up on %s without hanging", async (route) => {
    const { result } = await render(route, { loadMs: 1_000, totalMs: 3_000 });
    expect(result).toMatchObject({ kind: "failed", retryable: true });
  });

  it.each([
    ["/forbidden", { kind: "blocked", httpStatus: 403, retryable: false }],
    ["/challenge", { kind: "blocked", httpStatus: 503, retryable: false }],
    ["/missing", { kind: "failed", httpStatus: 404, retryable: false }],
    ["/broken", { kind: "failed", httpStatus: 500, retryable: true }],
    ["/busy", { kind: "failed", httpStatus: 429, retryable: true, retryAfterMs: 7_000 }],
    ["/archive", { kind: "skipped", reason: "not_html" }],
    ["/data.json", { kind: "skipped", reason: "not_html" }],
  ])("reports %s", async (route, expected) => {
    const { result, file } = await render(route);
    expect(result).toMatchObject(expected);
    await expect(readFile(file)).rejects.toThrow();
  });

  it("leaves no partial files behind", async () => {
    expect((await readdir(folder)).filter((name) => !name.endsWith(".pdf"))).toEqual([]);
  });
});

describe("links to PDFs", () => {
  it("saves the original when Chromium downloads it", async () => {
    const { result, file } = await render("/file.pdf");
    expect(result).toMatchObject({ kind: "saved", httpStatus: 200, finalUrl: site.url("/file.pdf") });
    expect(await readFile(file)).toEqual(TINY_PDF);
  });

  it("saves the original when Chromium opens its viewer", async () => {
    const full = await openBrowser({ channel: "chromium" });
    try {
      const { result, file } = await render("/file.pdf", {}, full);
      expect(result).toMatchObject({ kind: "saved", httpStatus: 200 });
      expect(await readFile(file)).toEqual(TINY_PDF);
    } finally {
      await full.close();
    }
  });

  it("refuses one over the size limit", async () => {
    const { result } = await render("/file.pdf", { originalPdfBytes: 10 });
    expect(result).toMatchObject({ kind: "failed", retryable: false });
  });
});

describe("a browser crash", () => {
  // Different moments leave different calls unanswered.
  it.each([0, 20, 60, 150, 400])("ends the page at once when it happens after %i ms", async (delay) => {
    const own = await openBrowser();
    try {
      const cdp = await own.browser.newBrowserCDPSession();
      const { processInfo } = await cdp.send("SystemInfo.getProcessInfo");
      const pid = processInfo.find(({ type }) => type === "browser")!.id;
      const rendering = render("/hang", {}, own);
      await new Promise((resolve) => setTimeout(resolve, delay));
      const killed = performance.now();
      process.kill(pid, "SIGKILL");
      expect((await rendering).result).toMatchObject({ kind: "failed", retryable: true });
      expect(performance.now() - killed).toBeLessThan(2_000);
    } finally {
      await own.close();
    }
  });
});

describe("browser", () => {
  it("adds the crawler name to the user agent", async () => {
    const page = await session.context.newPage();
    expect(await page.evaluate(() => navigator.userAgent)).toMatch(/Chrome\/.* SiteToPDF\/1\.0$/);
    await page.close();
  });

  it("hides banners and unpins headers", async () => {
    const page = await session.context.newPage();
    page.on("dialog", (dialog) => void dialog.dismiss());
    await page.goto(site.url("/article"));
    await cleanOverlays(page);
    const styles = await page.evaluate(() =>
      ["#onetrust-consent-sdk", "#site-header", "#side"].map((selector) => {
        const style = getComputedStyle(document.querySelector(selector)!);
        return style.display === "none" ? "hidden" : style.position;
      }),
    );
    expect(styles).toEqual(["hidden", "static", "absolute"]);
    await page.close();
  });
});
