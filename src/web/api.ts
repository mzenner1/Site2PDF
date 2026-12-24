import type { Job, PageRecord, PageStatus } from "../shared/job.js";
import type { JobSettings } from "../shared/settings.js";

export class RequestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface PageList {
  total: number;
  pages: PageRecord[];
}

export const PAGES_PER_VIEW = 100;

async function request<T>(method: string, path: string, options: { body?: object; signal?: AbortSignal } = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      signal: options.signal ?? null,
      ...(options.body && { body: JSON.stringify(options.body), headers: { "content-type": "application/json" } }),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    throw new RequestError(0, NOT_RUNNING);
  }
  if (response.status === 204) return undefined as T;
  const body = (await response.json().catch(() => undefined)) as T & { error?: { message: string } };
  if (response.ok && body !== undefined) return body;
  // Without our own error format, the answer came from a proxy in front of the app.
  throw new RequestError(response.status, body?.error?.message ?? NOT_RUNNING);
}

const NOT_RUNNING = "Site to PDF is not responding. Check that the app is still running.";

export const api = {
  createJob: (url: string, settings: Partial<JobSettings>) => request<Job>("POST", "/jobs", { body: { url, settings } }),
  listJobs: async (signal: AbortSignal) => (await request<{ jobs: Job[] }>("GET", "/jobs", { signal })).jobs,
  getJob: (id: string, signal: AbortSignal) => request<Job>("GET", `/jobs/${id}`, { signal }),
  listPages: (id: string, status: PageStatus | undefined, offset: number, signal: AbortSignal) => {
    const query = new URLSearchParams({ offset: String(offset), limit: String(PAGES_PER_VIEW), ...(status && { status }) });
    return request<PageList>("GET", `/jobs/${id}/pages?${query}`, { signal });
  },
  cancelJob: (id: string) => request<Job>("POST", `/jobs/${id}/cancel`),
  deleteJob: (id: string) => request<void>("DELETE", `/jobs/${id}`),
  zipUrl: (id: string) => `/api/jobs/${id}/zip`,
  pdfUrl: (id: string, pageId: number) => `/api/jobs/${id}/pages/${pageId}/pdf`,
};
