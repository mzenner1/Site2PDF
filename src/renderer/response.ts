import type { Page, Response } from "playwright";
import { withTimeout } from "./timeout.js";

export interface PageProblem {
  kind: "blocked" | "failed";
  error: string;
  retryable: boolean;
  retryAfterMs?: number;
}

/** Decides from the HTTP status alone whether a page is unusable (SPEC 5.5). */
export function problemFromStatus(status: number, retryAfter?: string): PageProblem | undefined {
  if (status < 400) return undefined;
  if (status === 401) return { kind: "blocked", error: "This page requires a login.", retryable: false };
  if (status === 403) return { kind: "blocked", error: "This site blocked automated access.", retryable: false };
  if (status === 429 || status >= 500) {
    const error = status === 429 ? "The site asked us to slow down (429)." : `The site had a server error (${status}).`;
    const retryAfterMs = parseRetryAfter(retryAfter);
    return { kind: "failed", error, retryable: true, ...(retryAfterMs !== undefined && { retryAfterMs }) };
  }
  if (status === 404 || status === 410) return { kind: "failed", error: `Page not found (${status}).`, retryable: false };
  return { kind: "failed", error: `The site refused the request (${status}).`, retryable: false };
}

/** Retry-After is either a number of seconds or a date. */
export function parseRetryAfter(value: string | undefined, now = Date.now()): number | undefined {
  if (!value) return undefined;
  if (/^\s*\d+\s*$/.test(value)) return Number(value) * 1000;
  const date = Date.parse(value);
  return Number.isNaN(date) ? undefined : Math.max(0, date - now);
}

/** Markers that only full-page challenges use. A CAPTCHA on a contact form must not match. */
const CHALLENGE_SELECTOR = [
  "#challenge-form",
  "#challenge-error-text",
  "#px-captcha",
  "iframe[src*='geo.captcha-delivery.com']",
  "iframe[src*='_Incapsula_Resource']",
  "form#captcha-form[action='index']",
].join(",");

export async function isChallengePage(page: Page, response: Response | undefined): Promise<boolean> {
  if (response?.headers()["cf-mitigated"] === "challenge") return true;
  const found = page.evaluate((selector) => document.querySelector(selector) !== null, CHALLENGE_SELECTOR);
  return withTimeout(found, 5_000, "Checking for a challenge page");
}

const NETWORK_ERRORS: Record<string, string> = {
  ERR_NAME_NOT_RESOLVED: "The site's address could not be found.",
  ERR_CONNECTION_REFUSED: "The site refused the connection.",
  ERR_CONNECTION_RESET: "The site closed the connection.",
  ERR_CONNECTION_TIMED_OUT: "The site did not respond.",
  ERR_INTERNET_DISCONNECTED: "There is no internet connection.",
  ERR_TOO_MANY_REDIRECTS: "The page redirects in a loop.",
};

export function describeError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const code = /net::(ERR_[A-Z_]+)/.exec(message)?.[1];
  if (code?.startsWith("ERR_CERT_")) return "The site's security certificate is not valid.";
  if (code) return NETWORK_ERRORS[code] ?? `The page could not be loaded (${code}).`;
  if (message.includes("Executable doesn't exist")) {
    return "The browser is not installed. Run: npx playwright install chromium";
  }
  if (error instanceof Error && error.name === "TimeoutError") return "The page took too long to load.";
  return message.split("\n")[0] ?? "Unknown error";
}
