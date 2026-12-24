import type { PageRecord } from "../shared/job.js";
import { api } from "./api.js";
import { StatusBadge } from "./parts.js";
import { PAGE_STATUS, pageReason, shortUrl } from "./wording.js";

export function PageTable({ jobId, pages }: { jobId: string; pages: PageRecord[] }) {
  if (pages.length === 0) return <p>No pages to show here.</p>;
  return (
    <table aria-labelledby="pages-heading">
      <thead>
        <tr>
          <th scope="col">Page</th>
          <th scope="col">Status</th>
          <th scope="col">Reason</th>
          <th scope="col">PDF</th>
        </tr>
      </thead>
      <tbody>
        {pages.map((page) => (
          <tr key={page.id}>
            <td className="page-name">
              {page.title && <span className="page-title">{page.title}</span>}
              {/* The crawler only records http and https addresses, so this link is safe to offer. */}
              <a href={page.url} target="_blank" rel="noreferrer">
                {shortUrl(page.url)}
              </a>
            </td>
            <td>
              <StatusBadge kind={page.status} {...PAGE_STATUS[page.status]} />
            </td>
            <td className="page-reason">{pageReason(page)}</td>
            <td>
              {page.file && (
                <a href={api.pdfUrl(jobId, page.id)} target="_blank" rel="noreferrer">
                  Open<span className="visually-hidden"> PDF of {page.title || shortUrl(page.url)}</span>
                </a>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
