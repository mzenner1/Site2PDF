import type { Job, JobStatus, PageRecord, PageStatus } from "../shared/job.js";

/** Each status has a symbol as well as a color, so that color is never the only sign. */
export const JOB_STATUS: Record<JobStatus, { label: string; symbol: string }> = {
  queued: { label: "Waiting", symbol: "…" },
  running: { label: "Saving pages", symbol: "▸" },
  completed: { label: "Finished", symbol: "✓" },
  cancelled: { label: "Cancelled", symbol: "–" },
  failed: { label: "Failed", symbol: "✕" },
  interrupted: { label: "Interrupted", symbol: "!" },
};

export const PAGE_STATUS: Record<PageStatus, { label: string; symbol: string }> = {
  done: { label: "Saved", symbol: "✓" },
  rendering: { label: "Saving", symbol: "▸" },
  queued: { label: "Waiting", symbol: "…" },
  skipped: { label: "Skipped", symbol: "–" },
  blocked: { label: "Blocked", symbol: "⊘" },
  failed: { label: "Failed", symbol: "✕" },
};

export const isActive = (job: Job): boolean => job.status === "queued" || job.status === "running";

const count = (value: number) => value.toLocaleString("en-US");
const pages = (value: number) => (value === 1 ? "1 page" : `${count(value)} pages`);

/** Pages are discovered along the way, so there is no honest percentage to show. */
export function progressText(job: Job): string {
  const found = Object.values(job.counts).reduce((sum, value) => sum + value, 0);
  return `${count(job.counts.done)} saved, ${count(found)} found${isActive(job) ? " so far" : ""}`;
}

export function truncatedText({ settings, unvisited }: Job): string {
  const known = unvisited === 1 ? "1 known page was" : `${count(unvisited)} known pages were`;
  return `Stopped at the ${count(settings.maxPages)}-page limit. ${known} not saved.`;
}

/** What the person should know about how the job stands, beyond its counts. */
export function jobMessage(job: Job): string | undefined {
  switch (job.status) {
    case "queued":
      return "Another job is running. This one starts when it ends.";
    case "failed":
      return job.error ?? "No pages could be saved.";
    case "cancelled":
      return job.counts.done > 0 ? "You cancelled this job. The pages saved before that are kept." : "You cancelled this job.";
    case "interrupted":
      return `The app closed while this job was running. ${job.counts.done > 0 ? `${pages(job.counts.done)} saved before that ${job.counts.done === 1 ? "is" : "are"} kept.` : "Start it again to save the site."}`;
    default:
      return undefined;
  }
}

export function pageReason(page: PageRecord): string {
  if (page.error) return page.error;
  if (page.skipReason === "cancelled") return "The job was cancelled before this page was saved.";
  if (page.status === "rendering" && page.attempts > 1) return `Trying again (attempt ${page.attempts}).`;
  return page.warnings.join(" ");
}

export function elapsedText(job: Job, now: number): string {
  if (!job.startedAt) return "";
  const end = job.finishedAt ? Date.parse(job.finishedAt) : now;
  const seconds = Math.max(0, Math.round((end - Date.parse(job.startedAt)) / 1000));
  const [h, m, s] = [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60];
  if (h > 0) return `${h} h ${m} min`;
  return m > 0 ? `${m} min ${s} s` : `${s} s`;
}

export function dateText(iso: string): string {
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

/** The address without the parts that are the same everywhere. */
export function shortUrl(url: string): string {
  return url.replace(/^https?:\/\//, "").replace(/^([^/]+)\/$/, "$1");
}
