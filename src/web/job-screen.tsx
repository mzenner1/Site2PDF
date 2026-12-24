import { useCallback, useState } from "react";
import type { Job, PageStatus } from "../shared/job.js";
import { api, PAGES_PER_VIEW, RequestError, type PageList } from "./api.js";
import { messageOf, usePolling, useScreenHeading } from "./hooks.js";
import { PageTable } from "./page-table.js";
import { DeleteButton, Notice, StatusBadge } from "./parts.js";
import { elapsedText, isActive, JOB_STATUS, jobMessage, PAGE_STATUS, progressText, shortUrl, truncatedText } from "./wording.js";

interface View {
  job: Job;
  list: PageList;
  loadedAt: number;
}

const FILTERS: PageStatus[] = ["done", "rendering", "queued", "skipped", "blocked", "failed"];
const isViewLive = ({ job }: View) => isActive(job);

export function JobScreen({ id }: { id: string }) {
  const [status, setStatus] = useState<PageStatus>();
  const [offset, setOffset] = useState(0);
  const load = useCallback(
    async (signal: AbortSignal): Promise<View> => {
      // The job comes first: if it has finished, the page list that follows is final too.
      const job = await api.getJob(id, signal);
      return { job, list: await api.listPages(id, status, offset, signal), loadedAt: Date.now() };
    },
    [id, status, offset],
  );
  const { data, error, refresh } = usePolling(load, isViewLive);
  const heading = useScreenHeading(data ? shortUrl(data.job.startUrl) : "Job");
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string>();

  if (error instanceof RequestError && error.status === 404) {
    return (
      <>
        <h1>This job does not exist</h1>
        <p>
          It may have been deleted. <a href="#/">Go to the start page</a>
        </p>
      </>
    );
  }
  const problem = error !== undefined && <Notice kind="error">{messageOf(error)}</Notice>;
  if (!data) return problem || <p>Loading…</p>;

  const { job, list, loadedAt } = data;
  const active = isActive(job);
  const message = jobMessage(job);
  const cancel = async () => {
    setCancelling(true);
    setCancelError(undefined);
    try {
      await api.cancelJob(id);
      refresh();
    } catch (reason) {
      setCancelError(messageOf(reason));
    }
    setCancelling(false);
  };
  const choose = (next: PageStatus | undefined) => {
    setStatus(next);
    setOffset(0);
  };
  const found = Object.values(job.counts).reduce((sum, value) => sum + value, 0);

  return (
    <>
      <p>
        <a href="#/">← All jobs</a>
      </p>
      <h1 ref={heading} tabIndex={-1} className="job-title">
        {shortUrl(job.startUrl)}
      </h1>
      <div className="summary">
        <span role="status">
          <StatusBadge kind={job.status} {...JOB_STATUS[job.status]} />
        </span>
        <strong>{progressText(job)}</strong>
        <span className="muted">{elapsedText(job, loadedAt)}</span>
        <div className="actions">
          {active && (
            <button type="button" disabled={cancelling} onClick={() => void cancel()}>
              {cancelling ? "Cancelling…" : "Cancel"}
            </button>
          )}
          {!active && <DeleteButton job={job} onDeleted={() => (window.location.hash = "/")} />}
          {!active && job.counts.done > 0 && (
            <a className="button primary" href={api.zipUrl(id)} download>
              Download ZIP
            </a>
          )}
        </div>
      </div>

      {problem}
      {cancelError && <Notice kind="error">{cancelError}</Notice>}
      {message && <Notice kind={job.status === "failed" ? "error" : "info"}>{message}</Notice>}
      {job.truncated && <Notice kind="warning">{truncatedText(job)}</Notice>}
      {job.warnings.map((warning) => (
        <Notice key={warning} kind="warning">
          {warning}
        </Notice>
      ))}

      <h2 id="pages-heading">Pages</h2>
      <div className="filters" role="group" aria-label="Show pages by status">
        <FilterButton label="All" count={found} selected={status === undefined} onClick={() => choose(undefined)} />
        {FILTERS.map((option) => (
          <FilterButton
            key={option}
            label={PAGE_STATUS[option].label}
            count={job.counts[option]}
            selected={status === option}
            onClick={() => choose(option)}
          />
        ))}
      </div>
      <PageTable jobId={id} pages={list.pages} />
      {list.total > PAGES_PER_VIEW && (
        <nav className="paging" aria-label="More pages">
          <button type="button" disabled={offset === 0} onClick={() => setOffset(offset - PAGES_PER_VIEW)}>
            Previous
          </button>
          <span>
            {offset + 1}–{Math.min(offset + PAGES_PER_VIEW, list.total)} of {list.total.toLocaleString("en-US")}
          </span>
          <button type="button" disabled={offset + PAGES_PER_VIEW >= list.total} onClick={() => setOffset(offset + PAGES_PER_VIEW)}>
            Next
          </button>
        </nav>
      )}
    </>
  );
}

function FilterButton({ label, count, selected, onClick }: { label: string; count: number; selected: boolean; onClick: () => void }) {
  return (
    <button type="button" aria-pressed={selected} onClick={onClick}>
      {label} <span className="muted">{count.toLocaleString("en-US")}</span>
    </button>
  );
}
