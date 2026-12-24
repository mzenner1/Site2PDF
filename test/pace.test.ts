import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Pace } from "../src/crawler/pace.js";

// node:timers/promises is not covered by fake timers, so these use short real waits.
let started: number;
beforeEach(() => (started = performance.now()));
afterEach(() => vi.restoreAllMocks());
const elapsed = () => performance.now() - started;
const signal = new AbortController().signal;

it("spaces out visits across all callers", async () => {
  const pace = new Pace(50, 1, signal);
  await Promise.all([pace.turn(), pace.turn(), pace.turn()]);
  expect(elapsed()).toBeGreaterThanOrEqual(95);
});

it("only lets the site slow it down", async () => {
  const pace = new Pace(60, 1, signal);
  pace.slowDownTo(1);
  await pace.turn();
  await pace.turn();
  expect(elapsed()).toBeGreaterThanOrEqual(55);
});

it("holds every caller during a pause, and doubles pauses without Retry-After", async () => {
  const pace = new Pace(0, 40, signal);
  pace.pause(undefined);
  pace.pause(undefined); // Same slowdown, reported by another page.
  await pace.turn();
  expect(elapsed()).toBeGreaterThanOrEqual(38);
  expect(elapsed()).toBeLessThan(75);
  const second = performance.now();
  pace.pause(undefined);
  await pace.turn();
  expect(performance.now() - second).toBeGreaterThanOrEqual(78);
});

it("caps Retry-After at two minutes", async () => {
  const pace = new Pace(0, 1, signal);
  pace.pause(3_600_000);
  const now = Date.now();
  vi.spyOn(Date, "now").mockReturnValue(now + 120_001);
  await pace.turn();
});

it("stops waiting when cancelled", async () => {
  const cancel = new AbortController();
  const pace = new Pace(0, 1, cancel.signal);
  pace.pause(60_000);
  const turn = pace.turn();
  cancel.abort();
  await expect(turn).rejects.toThrow();
});
