# Site to PDF

A local web app: enter a URL, it crawls that site and saves every page as a PDF, then offers a ZIP.
Single user, runs on the user's own machine.

`SPEC.md` is the source of truth for behavior. Read it before starting a milestone. If the code and the spec need to disagree, raise it and update the spec in the same change.

## Stack

- TypeScript everywhere, `strict: true`, ES modules, current Node LTS, npm
- Server: Fastify. Validation: Zod
- Crawling and PDFs: Playwright with Chromium only (`page.pdf()` does not work in Firefox or WebKit)
- Frontend: React + Vite, plain CSS
- Tests: Vitest
- No Python, database, Redis, or Docker. State is in memory plus files under `data/`

## Commands

Keep this list accurate. Use the Node version in `.nvmrc` (`nvm use`).

- `npx playwright install chromium`: one-time browser install
- `npm run dev`: server and Vite together
- `npm run build` / `npm start`: production build / serve UI and API from one port
- `npm test`: all tests
- `npm run check`: typecheck and lint
- `npm run pdf -- <url>`: save one page as a PDF, by default to `data/page.pdf`
- `npm run crawl -- <url>`: crawl a site into `data/jobs/<jobId>/` (run without a URL to list the options)
- `npm run soak`: crawl 500 local pages and report memory (Linux)

## Layout

```
src/shared/    Zod schemas and types used by both server and web
src/server/    routes, job manager, storage
src/crawler/   URL rules, robots, sitemap, frontier, crawl loop
src/renderer/  browser lifecycle, page preparation, PDF output
src/web/       React UI
scripts/       command-line entry points
deploy/        optional Apache proxy config
test/fixtures/ local test website
data/jobs/     generated output (gitignored)
```

`crawler/` and `renderer/` must not import from `server/` or `web/`. They should run from a test without HTTP.

## Rules

- **One visit per page.** Render, extract links, and save the PDF in the same page load. Do not crawl first and render later.
- **Never wait for `networkidle`.** Many sites never go idle. Follow the page preparation steps in the spec.
- **Every wait has a timeout.** No page may hang a job.
- **One bad page never fails the job.** Record the reason on that page and continue.
- **Always close pages and contexts** in `finally`.
- **No silent gaps.** Anything skipped, blocked, failed, or cut off by a limit appears in the manifest and UI.
- **All URLs go through the shared normalize and scope functions.** No ad hoc URL string handling.
- **Stream large files.** Do not hold ZIPs or a job's PDFs in memory.
- **Build file paths from generated names only,** never from raw URL text or request parameters.
- **Treat crawled pages as untrusted.** Render titles and URLs as text, never as HTML. Keep the Chromium sandbox on.
- **Do not add CAPTCHA solving, stealth plugins, proxy rotation, or other ways around blocks.** Report the page as blocked.
- **Bind to `127.0.0.1`.** Do not expose the server to the network.

## Testing

- Tests run against the fixture site on localhost, never live websites.
- Unit test URL normalization, scope, robots, and filenames thoroughly. Most crawler bugs start there.
- For renderer changes, open a generated PDF and look at it. A nonempty file can still be a blank page.
- Run `npm run check` and `npm test` before calling work done.

## Working style

- Build the milestones in `SPEC.md` in order, and stop after each with a short summary and how to try it.
- Prefer small functions and few dependencies. Ask before adding a dependency the spec does not name.
- Do not build anything under "Out of scope" unless asked.
