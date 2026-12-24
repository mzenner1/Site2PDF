import { chromium, type Browser, type BrowserContext } from "playwright";
import { withTimeout } from "./timeout.js";

const USER_AGENT_SUFFIX = "SiteToPDF/1.0";
export const VIEWPORT = { width: 1280, height: 900 };

export interface BrowserSession {
  browser: Browser;
  context: BrowserContext;
  userAgent: string;
  close(): Promise<void>;
}

/** With `ownSignals`, the caller closes the browser on Ctrl+C and similar, instead of Playwright. */
export async function openBrowser(options: { channel?: string; ownSignals?: boolean } = {}): Promise<BrowserSession> {
  // Playwright turns the Chromium sandbox off by default. We render untrusted pages, so keep it on.
  const browser = await chromium.launch({
    headless: true,
    chromiumSandbox: true,
    timeout: 30_000,
    ...(options.channel && { channel: options.channel }),
    ...(options.ownSignals && { handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false }),
  });
  try {
    const setup = whileConnected(browser, prepareContext(browser));
    return { browser, ...(await withTimeout(setup, 15_000, "Starting the browser")), close: () => closeBrowser(browser) };
  } catch (error) {
    await closeBrowser(browser);
    throw error;
  }
}

async function prepareContext(browser: Browser): Promise<{ context: BrowserContext; userAgent: string }> {
  const userAgent = `${await normalUserAgent(browser)} ${USER_AGENT_SUFFIX}`;
  const context = await browser.newContext({ viewport: VIEWPORT, userAgent });
  // Granting an empty list makes Chromium reject every permission request.
  await context.grantPermissions([]);
  return { context, userAgent };
}

/**
 * Rejects as soon as the browser is gone. Playwright usually does this by itself, but when the
 * browser crashes at an unlucky moment, some of its calls never return.
 */
export async function whileConnected<T>(browser: Browser | null, work: Promise<T>): Promise<T> {
  if (!browser) return work;
  let onLost = () => {};
  const lost = new Promise<never>((_, reject) => {
    onLost = () => reject(new Error("The browser stopped unexpectedly."));
    browser.once("disconnected", onLost);
    if (!browser.isConnected()) onLost();
  });
  try {
    return await Promise.race([work, lost]);
  } finally {
    browser.off("disconnected", onLost);
  }
}

async function normalUserAgent(browser: Browser): Promise<string> {
  const page = await browser.newPage();
  try {
    return await page.evaluate(() => navigator.userAgent);
  } finally {
    await page.close();
  }
}

async function closeBrowser(browser: Browser): Promise<void> {
  await withTimeout(browser.close(), 4_000, "Closing the browser").catch(() => undefined);
}
