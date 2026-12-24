import type { Page } from "playwright";
import { OVERLAY_SELECTORS } from "./overlays.js";
import { withTimeout } from "./timeout.js";

// Functions passed to page.evaluate run inside the web page. Do not declare named functions
// inside them: tsx wraps those in a helper that does not exist in the page.

/** Extra time for the page to answer, on top of the limit it enforces itself. */
const REPLY_MS = 2_000;

/** Scrolls down to trigger lazy loading, then back to the top. Returns false if a limit stopped it. */
export async function scrollThrough(page: Page, limits: { ms: number; pixels: number }): Promise<boolean> {
  const scroll = page.evaluate(async ({ ms, pixels }) => {
    const deadline = performance.now() + ms;
    let position = 0;
    let reachedEnd = false;
    while (!reachedEnd && position < pixels && performance.now() < deadline) {
      position = Math.min(position + window.innerHeight * 0.8, pixels);
      window.scrollTo({ top: position, behavior: "instant" });
      await new Promise((resolve) => setTimeout(resolve, 100));
      reachedEnd = position + window.innerHeight >= document.documentElement.scrollHeight;
    }
    window.scrollTo({ top: 0, behavior: "instant" });
    return reachedEnd;
  }, limits);
  return withTimeout(scroll, limits.ms + REPLY_MS, "Scrolling the page");
}

/** Waits for fonts and visible images. Returns false if some were still loading at the limit. */
export async function waitForAssets(page: Page, ms: number): Promise<boolean> {
  const wait = page.evaluate(async (limit) => {
    // Lazy images that are hidden never start loading, so waiting for them would always time out.
    const images = Array.from(document.images).filter(
      (image) => !image.complete && image.checkVisibility({ visibilityProperty: true }),
    );
    const loaded = Promise.all([
      document.fonts.ready,
      ...images.map(
        (image) =>
          new Promise((resolve) => {
            image.addEventListener("load", resolve, { once: true });
            image.addEventListener("error", resolve, { once: true });
          }),
      ),
    ]).then(() => true);
    return Promise.race([loaded, new Promise<boolean>((resolve) => setTimeout(() => resolve(false), limit))]);
  }, ms);
  return withTimeout(wait, ms + REPLY_MS, "Loading fonts and images");
}

/** The page title and every link in the live DOM, resolved against the page's base URL. */
export async function extractDetails(page: Page): Promise<{ title: string; links: string[] }> {
  const read = page.evaluate(() => {
    const links = Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]"), (a) => a.href);
    // Links inside SVG have an object here instead of text.
    return { title: document.title.trim(), links: [...new Set(links.filter((l) => typeof l === "string"))] };
  });
  return withTimeout(read, 5_000, "Reading links");
}

/** Hides known overlays and stops fixed or sticky elements from repeating on every sheet. */
export async function cleanOverlays(page: Page): Promise<void> {
  const clean = page.evaluate((selectors) => {
    const overlays = document.querySelectorAll<HTMLElement>(selectors.join(","));
    for (const overlay of overlays) overlay.style.setProperty("display", "none", "important");
    if (overlays.length > 0) {
      // Banners often lock scrolling, which would cut the PDF off after one sheet.
      document.documentElement.style.setProperty("overflow", "visible", "important");
      document.body.style.setProperty("overflow", "visible", "important");
    }
    for (const element of document.querySelectorAll<HTMLElement>("body, body *")) {
      const position = getComputedStyle(element).position;
      if (position === "fixed") element.style.setProperty("position", "absolute", "important");
      if (position === "sticky") element.style.setProperty("position", "static", "important");
    }
  }, OVERLAY_SELECTORS);
  await withTimeout(clean, 5_000, "Removing overlays");
}
