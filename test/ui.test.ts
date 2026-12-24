import path from "node:path";
import type { AddressInfo } from "node:net";
import { chromium, type Browser, type Page } from "playwright";
import { build } from "vite";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { openTestApp, removeFolder, temporaryFolder } from "./fixtures/app.js";
import { html, startFixtureSite, type FixtureSite } from "./fixtures/site.js";

/** Drives the real interface against the real server. */
let site: FixtureSite;
let folder: string;
let server: Awaited<ReturnType<typeof openTestApp>>;
let browser: Browser;
let page: Page;
let problems: string[];

beforeAll(async () => {
  folder = await temporaryFolder();
  const webFolder = path.join(folder, "web");
  [site, browser] = await Promise.all([
    startFixtureSite({
      "/robots.txt": html("", { status: 404 }),
      "/odd": html(`<title>&lt;img src=x onerror=alert(1)&gt;</title><a href="/missing">1</a> <a href="/forbidden">2</a> <a href="/about">3</a> <a href="/cycle-a">4</a>`),
      "/stuck": html(`<title>Stuck</title><a href="/hang">Hang</a>`),
    }),
    chromium.launch({ chromiumSandbox: true }),
    build({ configFile: path.resolve("vite.config.ts"), logLevel: "error", build: { outDir: webFolder } }),
  ]);
  server = await openTestApp(path.join(folder, "jobs"), undefined, webFolder);
  await server.app.listen({ host: "127.0.0.1", port: 0 });
  server.allowedHosts.push(`127.0.0.1:${(server.app.server.address() as AddressInfo).port}`);
}, 60_000);
afterAll(async () => {
  await browser?.close();
  await server?.close();
  await site?.close();
  await removeFolder(folder);
});

beforeEach(async () => {
  problems = [];
  page = await browser.newPage();
  page.setDefaultTimeout(6_000);
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !message.text().includes("Failed to load resource")) problems.push(message.text());
  });
  await page.goto(`http://${server.allowedHosts.at(-1)}/`);
});
afterEach(async () => {
  await page.close();
  expect(problems).toEqual([]);
});

const start = async (route: string) => {
  await page.getByLabel("Website address").fill(site.url(route));
  await page.getByRole("button", { name: "Start" }).click();
};

it("runs a job from the form to the ZIP, then deletes it", async () => {
  await page.getByLabel("Most pages to visit").fill("4");
  await page.getByText("Advanced").click();
  await page.getByLabel("Seconds between page visits").fill("0");
  await start("/odd");

  await page.getByText("Finished").waitFor();
  await page.getByText("2 saved, 5 found", { exact: true }).waitFor();
  await page.getByText("Stopped at the 4-page limit. 1 known page was not saved.").waitFor();
  await page.getByText("This site blocked automated access.").waitFor();
  await page.getByText("Page not found (404).").waitFor();
  // A page title is text, whatever it contains.
  await page.getByText("<img src=x onerror=alert(1)>").first().waitFor();

  await page.getByRole("button", { name: /^Saved/ }).click();
  await expect.poll(() => page.getByRole("row").count()).toBe(3);
  expect(await page.getByRole("button", { name: /^Saved/ }).getAttribute("aria-pressed")).toBe("true");

  const [popup] = await Promise.all([page.waitForEvent("popup"), page.getByRole("link", { name: /^Open PDF/ }).first().click()]);
  await popup.close();
  const [download] = await Promise.all([page.waitForEvent("download"), page.getByRole("link", { name: "Download ZIP" }).click()]);
  expect(download.suggestedFilename()).toMatch(/^127\.0\.0\.1-.*\.zip$/);
  expect(await download.failure()).toBeNull();

  page.on("dialog", (dialog) => void dialog.accept());
  await page.getByRole("button", { name: /^Delete/ }).click();
  await page.getByText("No jobs yet.").waitFor();
});

it("cancels a running job and lists it on the home page", async () => {
  await start("/stuck");
  await page.getByText("1 saved, 2 found so far").waitFor();
  expect(await page.getByRole("link", { name: "Download ZIP" }).count()).toBe(0);
  await page.getByRole("button", { name: "Cancel" }).click();
  await page.getByText("You cancelled this job.").waitFor();
  await page.getByRole("link", { name: "Download ZIP" }).waitFor();

  await page.getByRole("link", { name: "All jobs" }).click();
  await page.getByRole("listitem").filter({ hasText: "/stuck" }).getByText("Cancelled").waitFor();
});

it("explains mistakes and keeps what was typed", async () => {
  await page.getByLabel("Website address").fill("ftp://example.com");
  await page.getByRole("button", { name: "Start" }).click();
  expect(await page.getByRole("alert").textContent()).toBe("Only http and https addresses are supported.");
  expect(await page.getByLabel("Website address").inputValue()).toBe("ftp://example.com");
});

it("opens Advanced when a setting inside it is wrong", async () => {
  await page.getByText("Advanced").click();
  await page.getByLabel("Pages at the same time").fill("99");
  await page.getByText("Advanced").click();
  await start("/odd");
  await expect.poll(() => page.getByLabel("Pages at the same time").isVisible()).toBe(true);
});

it("works with the keyboard alone", async () => {
  await page.getByLabel("Website address").focus();
  await page.keyboard.type(site.url("/about"));
  await page.keyboard.press("Enter");
  await page.getByText("1 saved, 1 found", { exact: true }).waitFor();
  expect(await page.evaluate(() => document.title)).toContain("/about");
});

it("says so when a job does not exist", async () => {
  await page.goto(`http://${server.allowedHosts.at(-1)}/#/jobs/00000000-0000-4000-8000-000000000000`);
  await page.getByText("This job does not exist").waitFor();
});
