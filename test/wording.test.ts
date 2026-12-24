import { describe, expect, it } from "vitest";
import { createJob } from "../src/crawler/job-state.js";
import type { Job, PageRecord } from "../src/shared/job.js";
import { jobSettingsSchema } from "../src/shared/settings.js";
import { elapsedText, jobMessage, pageReason, progressText, shortUrl, truncatedText } from "../src/web/wording.js";

const job = (changes: Partial<Job> = {}): Job => ({ ...createJob("https://example.com/", jobSettingsSchema.parse({})), ...changes });
const counts = { queued: 70, rendering: 3, done: 42, skipped: 2, blocked: 1, failed: 0 };

describe("wording", () => {
  it("shows what was saved and found, without a percentage", () => {
    expect(progressText(job({ status: "running", counts }))).toBe("42 saved, 118 found so far");
    expect(progressText(job({ status: "completed", counts }))).toBe("42 saved, 118 found");
  });

  it("explains the page limit", () => {
    expect(truncatedText(job({ unvisited: 340 }))).toBe("Stopped at the 200-page limit. 340 known pages were not saved.");
    expect(truncatedText(job({ unvisited: 1 }))).toBe("Stopped at the 200-page limit. 1 known page was not saved.");
  });

  it("explains how a job ended", () => {
    expect(jobMessage(job({ status: "failed", error: "This site blocked automated access." }))).toBe("This site blocked automated access.");
    expect(jobMessage(job({ status: "completed" }))).toBeUndefined();
    expect(jobMessage(job({ status: "interrupted", counts }))).toBe("The app closed while this job was running. 42 pages saved before that are kept.");
  });

  it("gives a reason for each page that needs one", () => {
    const page: PageRecord = { id: 1, url: "https://example.com/", depth: 0, status: "done", warnings: [], attempts: 1 };
    expect(pageReason(page)).toBe("");
    expect(pageReason({ ...page, warnings: ["A.", "B."] })).toBe("A. B.");
    expect(pageReason({ ...page, status: "skipped", skipReason: "cancelled" })).toContain("cancelled");
    expect(pageReason({ ...page, status: "rendering", attempts: 2 })).toContain("attempt 2");
  });

  it.each([[0, "0 s"], [59, "59 s"], [61, "1 min 1 s"], [3_720, "1 h 2 min"]])("formats %i seconds", (seconds, expected) => {
    const startedAt = "2026-01-01T00:00:00.000Z";
    expect(elapsedText(job({ startedAt }), Date.parse(startedAt) + seconds * 1000)).toBe(expected);
  });

  it("shortens addresses", () => {
    expect(shortUrl("https://example.com/")).toBe("example.com");
    expect(shortUrl("http://example.com/a/")).toBe("example.com/a/");
  });
});
