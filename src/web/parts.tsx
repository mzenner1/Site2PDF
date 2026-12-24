import { useState } from "react";
import type { Job } from "../shared/job.js";
import { api } from "./api.js";
import { messageOf } from "./hooks.js";
import { shortUrl } from "./wording.js";

export function StatusBadge({ kind, label, symbol }: { kind: string; label: string; symbol: string }) {
  return (
    <span className={`badge badge-${kind}`}>
      <span aria-hidden="true">{symbol}</span> {label}
    </span>
  );
}

export function Notice({ kind = "info", children }: { kind?: "info" | "warning" | "error"; children: React.ReactNode }) {
  return (
    <p className={`notice notice-${kind}`} role={kind === "error" ? "alert" : undefined}>
      {children}
    </p>
  );
}

export function DeleteButton({ job, onDeleted }: { job: Job; onDeleted: () => void }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const remove = async () => {
    if (!window.confirm(`Delete this job for ${shortUrl(job.startUrl)} and its ${job.counts.done} saved PDFs?`)) return;
    setBusy(true);
    try {
      await api.deleteJob(job.id);
      onDeleted();
    } catch (problem) {
      setError(messageOf(problem));
      setBusy(false);
    }
  };
  return (
    <>
      <button type="button" className="quiet" disabled={busy} onClick={() => void remove()}>
        Delete<span className="visually-hidden"> job for {shortUrl(job.startUrl)}</span>
      </button>
      {error && <Notice kind="error">{error}</Notice>}
    </>
  );
}
