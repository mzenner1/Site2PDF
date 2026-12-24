import { afterEach, expect, it } from "vitest";
import type { Browser } from "playwright";
import { BrowserPool } from "../src/renderer/browser-pool.js";

let pool: BrowserPool;
afterEach(() => pool.close());
const browserOf = () => pool.use((context) => Promise.resolve(context.browser()!));

it("replaces the browser after its share of pages, once those are finished", async () => {
  pool = new BrowserPool(2);
  let finish = () => {};
  const held = new Promise<void>((resolve) => (finish = resolve));
  let first: Browser | undefined;
  const slow = pool.use(async (context) => {
    first = context.browser()!;
    await held;
  });
  expect(await browserOf()).toBe(first);
  const next = await browserOf();
  expect(next).not.toBe(first);
  expect(first?.isConnected()).toBe(true);
  finish();
  await slow;
  expect(first?.isConnected()).toBe(false);
  expect(next.isConnected()).toBe(true);
});

it("opens a new browser after a crash", async () => {
  pool = new BrowserPool();
  const first = await browserOf();
  await first.close();
  const next = await browserOf();
  expect(next).not.toBe(first);
  expect(next.isConnected()).toBe(true);
});
