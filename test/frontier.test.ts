import { describe, expect, it } from "vitest";
import { Frontier } from "../src/crawler/frontier.js";
import { createJob, JobState } from "../src/crawler/job-state.js";
import { jobSettingsSchema } from "../src/shared/settings.js";

const everything = () => true;
const url = (path: string) => `https://example.com/${path}`;

function setup(maxDepth = 3) {
  const state = new JobState(createJob(url(""), jobSettingsSchema.parse({})));
  const frontier = new Frontier(state, maxDepth);
  return { state, frontier, take: () => frontier.take()?.url };
}

describe("Frontier", () => {
  it("returns pages breadth first, each once", () => {
    const { frontier, take } = setup();
    frontier.addStart(url(""));
    frontier.add(url("deep"), 2, everything);
    frontier.add(url("a"), 1, everything);
    frontier.add(url("b"), 1, everything);
    frontier.add(url("a#x"), 1, everything);
    frontier.add(url(""), 1, everything);
    expect([take(), take(), take(), take()]).toEqual([url("a"), url("b"), url("deep"), undefined]);
  });

  it("ignores links outside the scope", () => {
    const { frontier, state } = setup();
    frontier.add("https://other.com/", 1, () => false);
    frontier.add("mailto:a@b.co", 1, everything);
    expect(state.pages).toEqual([]);
  });

  it("records files and traps without queueing them", () => {
    const { frontier, state, take } = setup();
    frontier.add(url("a.jpg"), 1, everything);
    frontier.add(url("a/a/a/a"), 1, everything);
    expect(state.pages.map((page) => page.skipReason)).toEqual(["not_html", "crawl_trap"]);
    expect(take()).toBeUndefined();
    expect(state.job.counts).toMatchObject({ queued: 0, skipped: 2 });
  });

  it("brings back a page past the depth limit when a shorter route appears", () => {
    const { frontier, state, take } = setup(2);
    frontier.add(url("a"), 3, everything);
    expect(state.pages[0]).toMatchObject({ status: "skipped", skipReason: "limit_reached" });
    frontier.add(url("a"), 2, everything);
    expect(state.job.counts).toMatchObject({ queued: 1, skipped: 0 });
    frontier.add(url("a"), 1, everything);
    expect([take(), take()]).toEqual([url("a"), undefined]);
  });
});
