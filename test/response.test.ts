import { describe, expect, it } from "vitest";
import { parseRetryAfter, problemFromStatus } from "../src/renderer/response.js";

describe("problemFromStatus", () => {
  it.each([
    [200, undefined, undefined],
    [401, "blocked", false],
    [403, "blocked", false],
    [404, "failed", false],
    [410, "failed", false],
    [418, "failed", false],
    [429, "failed", true],
    [500, "failed", true],
    [503, "failed", true],
  ])("%i", (status, kind, retryable) => {
    const problem = problemFromStatus(status);
    expect(problem?.kind).toBe(kind);
    expect(problem?.retryable).toBe(retryable);
  });
});

describe("parseRetryAfter", () => {
  const now = Date.parse("2026-01-01T00:00:00Z");
  it.each([
    ["120", 120_000],
    ["Thu, 01 Jan 2026 00:00:30 GMT", 30_000],
    ["Wed, 31 Dec 2025 00:00:00 GMT", 0],
    ["soon", undefined],
    [undefined, undefined],
  ])("%s", (value, expected) => {
    expect(parseRetryAfter(value, now)).toBe(expected);
  });
});
