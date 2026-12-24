# Site to PDF

Enter a website address, and this app saves every page it finds on that site as its own PDF. You can open the PDFs one by one or download them all as a ZIP. It runs on your own computer, for one person.

## Set up

You need [Node.js](https://nodejs.org) 26 or newer. With [nvm](https://github.com/nvm-sh/nvm), `nvm install` picks the right version.

```
npm install
npx playwright install chromium
npm run build
```

If Chromium does not start on Linux, it may be missing system libraries. `npx playwright install-deps chromium` installs them and asks for your password.

## Use

```
nvm use      # in each new terminal, if you use nvm
npm start
```

Open <http://localhost:3000>, enter an address, and press **Start**. Stop the app with Ctrl+C. Jobs that were running are marked as interrupted, and their finished PDFs are kept.

PDFs are stored in `data/jobs/`. Deleting a job in the app deletes its files.

### Without the interface

```
npm run crawl -- example.com --max-pages 20    # a whole site
npm run pdf -- example.com/about               # one page, saved as data/page.pdf
```

Run either one without an address to see its options. Jobs made with `npm run crawl` appear in the app the next time it starts.

## What to expect

- **Only pages that can be found are saved.** That means pages linked from other pages or listed in the site's sitemap.
- **Blocks are reported, not bypassed.** Pages behind a login, a CAPTCHA, or a bot check are listed as blocked.
- **The page limit counts visits.** Pages that fail count too, so a limit of 200 can give fewer than 200 PDFs.
- **PDFs use the width of the paper.** Many sites show their tablet layout at that width, not the desktop one.
- **Some pop-ups may remain.** Common cookie banners and chat widgets are hidden, but a site's own pop-ups can still appear. Add selectors to `src/renderer/overlays.ts` to hide more.
- **The crawler follows `robots.txt`.** Turn that off only for sites you own or have permission to crawl.

## Settings

Set these as environment variables, for example `PORT=4000 npm start`.

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Port of the app |
| `DATA_DIR` | `./data` | Where jobs are stored |
| `ALLOW_PRIVATE_NETWORK` | `false` | Set to `true` to save sites on your own computer or network, such as `.local` sites |
| `ALLOWED_HOSTS` | `site2pdf.local` | Other names you open the app under, separated by commas |

## Use it at site2pdf.local with Apache

This is optional. The app still has to be running.

```
sudo a2enmod proxy proxy_http
sudo cp deploy/site2pdf.local.conf /etc/apache2/sites-available/
sudo a2ensite site2pdf.local
sudo apache2ctl configtest && sudo systemctl reload apache2
```

Then point `site2pdf.local` to Apache in your hosts file. The config allows access only from the same computer, including Windows when Apache runs in WSL2.

**Do not make this app public.** It has no login, and it opens any address it is given. Section 10 of `SPEC.md` lists what public hosting would need.

## If something goes wrong

| Problem | Try this |
|---|---|
| "Site to PDF needs Node.js 26" | Run `nvm use` in this folder. Each new terminal needs it. |
| `site2pdf.local` shows "Service Unavailable" | The app is not running. Run `npm start`. |
| "This address is not allowed" | Add the name you use to `ALLOWED_HOSTS`. |
| "This address is on a private or local network" | Start with `ALLOW_PRIVATE_NETWORK=true npm start`. |
| "The browser is not installed" or a launch error | Run `npx playwright install chromium`. |
| The home page is missing | Run `npm run build`, then start the app again. |
| Port 3000 is in use | Choose another with `PORT`. With Apache, change it in the config too. |

## Develop

```
npm run dev      # the app at http://127.0.0.1:5173, reloading on changes
npm test         # all tests, against a local test site
npm run check    # types and lint
npm run soak     # crawl 500 local pages and report memory (Linux)
```

`SPEC.md` describes how the app should behave, and `CLAUDE.md` has the rules for changing it.
