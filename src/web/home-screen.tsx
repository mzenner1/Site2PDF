import type { Job } from "../shared/job.js";
import { api } from "./api.js";
import { messageOf, usePolling, useScreenHeading } from "./hooks.js";
import { JobForm } from "./job-form.js";
import { DeleteButton, Notice, StatusBadge } from "./parts.js";
import { dateText, isActive, JOB_STATUS, progressText, shortUrl } from "./wording.js";

const anyActive = (jobs: Job[]) => jobs.some(isActive);

export function HomeScreen() {
  const heading = useScreenHeading("New job");
  const { data: jobs, error, refresh } = usePolling(api.listJobs, anyActive);
  return (
    <>
      <h1 ref={heading} tabIndex={-1}>
        Save a website as PDFs
      </h1>
      <p className="intro">Enter an address. Every page found on that site is saved as its own PDF, ready to download together.</p>
      <JobForm />

      <h2>Earlier jobs</h2>
      {error !== undefined && <Notice kind="error">{messageOf(error)}</Notice>}
      {jobs?.length === 0 && <p>No jobs yet. They will be listed here.</p>}
      {jobs && jobs.length > 0 && (
        <ul className="jobs">
          {jobs.map((job) => (
            <li key={job.id}>
              <div className="job-name">
                <a href={`#/jobs/${job.id}`}>{shortUrl(job.startUrl)}</a>
                <span className="muted">{dateText(job.createdAt)}</span>
              </div>
              <StatusBadge kind={job.status} {...JOB_STATUS[job.status]} />
              <span className="job-progress">{progressText(job)}</span>
              <div className="job-action">{!isActive(job) && <DeleteButton job={job} onDeleted={refresh} />}</div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
