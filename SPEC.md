# Site to PDF: Specification

## 1. Goal

The user enters any public website URL. The app finds the pages on that site, saves each one as its own PDF, shows live progress, and provides a ZIP download.

### What "any URL" means

The app accepts any public `http` or `https` URL and makes a best effort on it, including sites that render with JavaScript. It cannot guarantee a PDF for every page on the internet:

- It finds only pages that are linked from other pages or listed in a sitemap.
- Pages behind a login, CAPTCHA, or bot block are reported, not bypassed.
- Sites that route entirely with URL fragments (`/#/about`) are treated as one page.

### Out of scope for v1

Logins, merged PDFs, text extraction or OCR, scheduled crawls, user accounts, public hosting, and resuming a job after a restart.

## 2. User flow

1. Enter a URL. If the scheme is missing, use `https://`.
2. Optionally change settings, then press **Start**.
3. Watch counts and a page list update. **Cancel** is available throughout.
4. Download the ZIP, or open individual PDFs.
5. Return to earlier jobs from the home page, or delete them.

## 3. Job settings

| Setting | Default | Allowed |
|---|---|---|
| `maxPages` | 200 | 1 to 5,000 |
| `maxDepth` (links from the start page) | 10 | 0 to 50 |
| `concurrency` | 3 | 1 to 8 |
| `delayMs` (between page visits, job-wide) | 500 | 0 to 10,000 |
| `includeSubdomains` | false | boolean |
| `pathPrefix` (e.g. `/docs`) | none | must start with `/` |
| `excludePatterns` (`*` wildcard on path and query) | none | up to 50 |
| `paperSize` | Letter | Letter, A4 |
| `orientation` | portrait | portrait, landscape |
| `mediaType` | screen | screen, print |
| `cleanOverlays` | true | boolean |
| `respectRobots` | true | boolean |

The main form shows the URL, `maxPages`, and `paperSize`. The rest sit under "Advanced". Next to `respectRobots`, state that it should be turned off only for sites the user owns or has permission to crawl.

## 4. Crawling

### 4.1 Finding pages

1. Visit the start URL. If it redirects, the final host becomes the job's host.
2. Fetch `robots.txt` from that host.
3. Read sitemaps listed in `robots.txt`, or `/sitemap.xml` if none are listed. Support sitemap indexes and gzip. Cap at 50 sitemap files, 50,000 URLs, 50 MB and 20 seconds per file, and 2 minutes in total.
4. Process pages breadth first. After each page renders, collect `a[href]` links from the live DOM.
5. Sitemap URLs have depth 1. Links have their parent's depth plus 1.

A missing or broken sitemap is normal, not an error. If a sitemap limit cuts the list short, add a job warning.

If the start page is blocked or gives no response, the job ends there.

### 4.2 Normalizing URLs

Before comparing or queueing a URL:

- Resolve it against the page's base URL, and keep only `http` and `https`
- Lowercase the scheme and host, and drop default ports
- Remove the fragment
- Remove `utm_*`, `gclid`, `fbclid`, `msclkid`, `mc_cid`, and `mc_eid`
- Sort the remaining query parameters

Do not alter trailing slashes or path case, since servers may treat them differently. Normalize again after redirects. If the final URL is already claimed by another page, mark this one `skipped: duplicate`.

### 4.3 Scope

A URL is in scope when:

- Its host matches the job host, treating `www.example.com` and `example.com` as the same, or is a subdomain when `includeSubdomains` is on
- It is under `pathPrefix`, when set, matching on whole path segments (`/docs` does not match `/docs-old`)
- It matches no exclude pattern
- It is within `maxDepth`

Links left out by the host, path, or exclude filters are the user's choice and are not recorded. Links beyond `maxDepth` are recorded as `skipped: limit_reached`.

The start URL is always visited, whatever the path filters or `robots.txt` say. Check scope again after redirects.

Do not queue links that are obviously files, such as images, video, audio, archives, fonts, scripts, or stylesheets. Record them as `skipped: not_html`. PDF links are kept; see 5.4.

### 4.4 Infinite spaces

Calendars and filters can create endless URLs. Besides `maxPages` and `maxDepth`:

- Skip URLs longer than 2,000 characters
- Skip URLs where the same path segment appears more than 3 times
- Allow at most 50 query-string variations of any one path

Record these as `skipped: crawl_trap`. `maxPages` counts pages visited, whether or not they were saved, so a site full of errors still ends. When it ends the crawl, set `truncated: true` and show how many known URLs were not visited.

### 4.5 Politeness

- Identify as `SiteToPDF/1.0`, appended to Chromium's normal user agent. Match `robots.txt` groups against `SiteToPDF`, falling back to `*`.
- Follow `Disallow`, `Allow`, and `Crawl-delay` when `respectRobots` is on. Use the longer of `Crawl-delay` and `delayMs`.
- If `robots.txt` returns a 4xx status, treat it as no rules. If it returns 5xx or is unreachable, retry, then stop the job with a clear message. The job is `failed`, but keeps the start page's PDF.
- `robots.txt` applies to one origin, so read it separately for each host in scope. If that fails for a host other than the job's, mark its pages `skipped: robots` and continue.
- On a 429 or 503, pause the whole job for `Retry-After` (capped at 2 minutes), or back off exponentially when it is absent.

## 5. Rendering

### 5.1 Browser

- Run one headless Chromium per job, with one browser context and a new page per URL.
- When the browser crashes, end its pages at once and retry them. Do not rely on Playwright to report it.
- Restart the browser every 100 pages to limit memory growth, and after a crash.
- Viewport is 1280 × 900.
- Dismiss JavaScript dialogs, close popups, and deny permission requests.

### 5.2 Preparing a page

1. `page.goto(url, { waitUntil: "load", timeout: 30_000 })`. If `load` times out but the document has content, continue and record a warning.
2. Check status and content type (5.4, 5.5).
3. Call `emulateMedia` with the chosen media type.
4. Scroll to the bottom in steps to trigger lazy loading, up to 10 seconds or 30,000 pixels, then return to the top.
5. Wait for fonts and visible images, up to 5 seconds.
6. Extract links and the title.
7. If `cleanOverlays` is on, hide known cookie banners and chat widgets using a maintained selector list. Change `position: fixed` to `absolute` and `sticky` to `static`, so headers do not repeat over content on every sheet. Never click consent buttons. Do this with the viewport set to the printable width, because responsive sites pin different elements at that width than at 1280 pixels.
8. Create the PDF.

The whole sequence has a 90-second limit. A failure in steps 4, 5, or 7 adds a warning and does not stop the PDF.

### 5.3 PDF options

`printBackground: true`, the chosen paper size and orientation, 10 mm margins, and `preferCSSPageSize: false`. Write to a temporary file, then rename it when complete.

### 5.4 Files that are not web pages

- **PDFs:** save the original file unchanged. Depending on the site and Chromium version, a PDF may arrive as a download event or as a normal response, so handle both. Limit 100 MB.
- **Anything else that is not HTML:** `skipped: not_html`.

### 5.5 Errors

| Situation | Result |
|---|---|
| 401, 403, or a recognized CAPTCHA or challenge page | `blocked`, no retry |
| 404, 410, other 4xx | `failed`, no retry |
| 429, 5xx, timeout, network error, browser crash | Retry twice with backoff, then `failed` |

Do not save error pages as PDFs. Challenge detection is a best effort; prefer missing one over discarding a real page.

## 6. Output

```
data/jobs/<jobId>/
  manifest.json
  pages/
    0001-home.pdf
    0002-about-us.pdf
```

- Filenames are a zero-padded sequence number plus a slug of the URL path, limited to `a-z`, `0-9`, and `-`, at most 80 characters before the extension. The number guarantees uniqueness.
- `manifest.json` contains the job and all page records. Write it atomically, at most once per second while running and always on completion.
- The ZIP contains `pages/` and `manifest.json`, and is streamed on request rather than stored.

## 7. Data model

```ts
type JobStatus =
  | "queued" | "running" | "completed"
  | "cancelled" | "failed" | "interrupted";

type PageStatus =
  | "queued" | "rendering" | "done"
  | "skipped" | "blocked" | "failed";

type SkipReason =
  | "duplicate" | "robots" | "out_of_scope"
  | "crawl_trap" | "not_html" | "limit_reached" | "cancelled";

interface Job {
  id: string;              // UUID
  startUrl: string;
  settings: JobSettings;   // section 3
  status: JobStatus;
  error?: string;
  warnings: string[];      // problems that affect the whole job
  truncated: boolean;
  unvisited: number;       // known pages left out by maxPages
  counts: Record<PageStatus, number>;
  createdAt: string;       // ISO 8601
  startedAt?: string;
  finishedAt?: string;
}

interface PageRecord {
  id: number;
  url: string;
  finalUrl?: string;
  title?: string;
  depth: number;
  status: PageStatus;
  skipReason?: SkipReason;
  httpStatus?: number;
  error?: string;
  warnings: string[];
  attempts: number;
  file?: string;
  bytes?: number;
}
```

Links to other sites are ignored, not recorded. `out_of_scope` applies to pages that redirect out of scope.

**Job outcomes:** a job is `completed` if at least one PDF was saved, even when other pages failed. It is `failed` if none were saved, or if it had to stop early (4.5). One job runs at a time and others wait in order. On startup, any job saved as `queued` or `running` becomes `interrupted`, and its finished PDFs stay available.

**Cancelling:** stop taking new pages, close the browser within 5 seconds, mark unfinished pages `skipped: cancelled`, and keep finished PDFs.

## 8. API

| Method and path | Purpose |
|---|---|
| `POST /api/jobs` | Create a job from `{ url, settings? }`. Returns 201 |
| `GET /api/jobs` | `{ jobs }`, newest first |
| `GET /api/jobs/:id` | Job and counts |
| `GET /api/jobs/:id/pages?status=&offset=&limit=` | `{ total, offset, limit, pages }`. 100 records by default, 500 at most |
| `POST /api/jobs/:id/cancel` | Cancel. Answers with the job once it has stopped, or unchanged if it already had |
| `GET /api/jobs/:id/pages/:pageId/pdf` | View one PDF |
| `GET /api/jobs/:id/zip` | Download the ZIP. Returns 409 while the job is active |
| `DELETE /api/jobs/:id` | Delete the job and its files. Returns 409 while the job is active |

Errors use `{ "error": { "code": string, "message": string } }`. The UI polls once per second while a job is active.

## 9. Interface

- **Home:** URL form with Advanced settings, and a list of earlier jobs.
- **Job:** status, counts, elapsed time, and a page table filterable by status, showing title, URL, status, reason, and PDF link. Because pages are discovered during the crawl, show "42 saved, 118 found so far", not a percentage.
- When `truncated` is true, show a notice such as "Stopped at the 200-page limit. 340 known pages were not saved."
- Explain failures in plain language, such as "This site blocked automated access."
- Usable by keyboard, with labeled inputs and status that does not rely on color alone.

## 10. Security

- Listen on `127.0.0.1` only.
- Reject API requests with an unexpected `Host` or `Origin` header, so a website open in the user's browser cannot control the app. Do not enable CORS.
- Before each visit, resolve the host and refuse loopback, private, link-local, and other reserved addresses, for IPv4 and IPv6. Check again after redirects. `ALLOW_PRIVATE_NETWORK=true` disables this for local sites and tests.
- A refused address is a `failed` page. If it is the start URL, the API refuses the job.
- Reject URLs containing a username or password.
- Validate job and page IDs, and confirm that resolved paths stay inside the job folder.

These address checks do not cover every subresource, redirect hop, or DNS change. That is accepted for a local tool. **Before any public hosting,** add authentication, quotas, and an isolated network that enforces the address rules on all browser traffic.

## 11. Configuration

| Variable | Default |
|---|---|
| `PORT` | 3000 |
| `DATA_DIR` | `./data` |
| `ALLOW_PRIVATE_NETWORK` | false |
| `ALLOWED_HOSTS` (extra `Host` values, separated by commas) | `site2pdf.local` |

The app needs no web server in front of it. `deploy/site2pdf.local.conf` is an optional Apache proxy that keeps access to this machine.

## 12. Dependencies

Runtime: `playwright`, `fastify`, `@fastify/static`, `zod`, `react`, `react-dom`, a `robots.txt` parser, an XML parser, and a streaming ZIP library.
Development: `typescript`, `vite`, `vitest`, `tsx`, `eslint`, `typescript-eslint`, type packages for Node and React, and a script runner for starting two processes.

Check that the smaller libraries are maintained before choosing them.

## 13. Milestones

1. **One page.** Project setup and the renderer. A script turns one URL into a good PDF.
2. **Whole site.** URL rules, robots, sitemaps, crawl loop, limits, retries, and manifest. Runs from a script.
3. **API.** Job manager, all endpoints, cancel, ZIP, restart handling, and security checks.
4. **Interface.** Home and job screens.
5. **Hardening.** Full fixture tests, a 500-page run, and a README.

## 14. Acceptance tests

The fixture site must include: normal links, a link cycle, JavaScript-rendered content and links, lazy images, a sticky header and cookie banner, a redirect, a link to a PDF, 404, 403, 429 with `Retry-After`, a page that never finishes loading, an endless calendar, a `robots.txt` with a disallowed path, and a sitemap listing an otherwise unlinked page.

v1 is done when:

- [x] Every reachable, allowed fixture page produces exactly one PDF
- [x] JavaScript content and lazy images are visible in the PDFs
- [x] The sitemap-only page is saved, and the disallowed page is never requested
- [x] The endless calendar stops, and its skipped pages are reported
- [x] The page that never finishes loading does not stall the job
- [x] Blocked and failed pages show the correct reason
- [x] Reaching `maxPages` sets `truncated` and shows the notice
- [x] Cancel stops within 5 seconds and keeps finished PDFs
- [ ] The ZIP opens on Windows and macOS, and its files match the manifest (checked on Windows, not yet on macOS)
- [x] A restart marks an active job `interrupted` and keeps its PDFs
- [x] A private address is refused by default, both directly and through a redirect
- [x] A 500-page fixture run finishes without steadily growing memory use
