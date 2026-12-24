import type { PageRecord } from "../shared/job.js";
import type { JobState } from "./job-state.js";
import { createTrapDetector, isFileLink, normalizeUrl, type ScopeCheck } from "./url-rules.js";

/** Every URL the job knows, and the ones still to visit, nearest to the start page first. */
export class Frontier {
  private readonly known = new Map<string, PageRecord>();
  private readonly waiting = new Map<number, PageRecord[]>();
  private readonly taken = new Set<PageRecord>();
  private readonly findTrap = createTrapDetector();

  constructor(
    private readonly state: JobState,
    private readonly maxDepth: number,
  ) {}

  addStart(url: string): PageRecord {
    const page = this.state.addPage(url, 0);
    this.known.set(url, page);
    this.taken.add(page);
    return page;
  }

  add(input: string, depth: number, inScope: ScopeCheck): void {
    const url = normalizeUrl(input);
    if (!url || !inScope(url)) return;
    const existing = this.known.get(url);
    if (existing) {
      this.moveCloser(existing, depth);
      return;
    }
    const page = this.state.addPage(url, depth);
    this.known.set(url, page);

    if (isFileLink(url)) {
      this.state.skipPage(page, "not_html", "This link is a file, not a page.");
      return;
    }
    const trap = this.findTrap(url);
    if (trap) this.state.skipPage(page, "crawl_trap", trap);
    else this.enqueue(page);
  }

  /** Pages finish out of order, so a shorter route to a page can turn up late. */
  private moveCloser(page: PageRecord, depth: number): void {
    const waiting = page.status === "queued" || page.skipReason === "limit_reached";
    if (depth >= page.depth || !waiting || this.taken.has(page)) return;
    this.state.updatePage(page, { depth, status: "queued", skipReason: undefined, error: undefined });
    this.enqueue(page);
  }

  private enqueue(page: PageRecord): void {
    if (page.depth > this.maxDepth) {
      this.state.skipPage(page, "limit_reached", `More than ${this.maxDepth} links away from the start page.`);
      return;
    }
    const list = this.waiting.get(page.depth);
    if (list) list.push(page);
    else this.waiting.set(page.depth, [page]);
  }

  /** The next page to visit. Each page is returned once. */
  take(): PageRecord | undefined {
    for (let depth = 0; depth <= this.maxDepth; depth++) {
      const list = this.waiting.get(depth);
      if (!list) continue;
      const page = this.takeFirst(list);
      if (page) return page;
      this.waiting.delete(depth);
    }
    return undefined;
  }

  private takeFirst(list: PageRecord[]): PageRecord | undefined {
    for (let page = list.shift(); page; page = list.shift()) {
      // A page that moved closer is still in its old list too.
      if (this.taken.has(page)) continue;
      this.taken.add(page);
      return page;
    }
    return undefined;
  }
}
