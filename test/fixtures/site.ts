import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";

export type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export const TINY_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

export function html(body: string, options: { status?: number; headers?: Record<string, string>; head?: string } = {}): Handler {
  return (_request, response) => {
    response.writeHead(options.status ?? 200, { "content-type": "text/html; charset=utf-8", ...options.headers });
    response.end(`<!doctype html><html><head>${options.head ?? ""}</head><body>${body}</body></html>`);
  };
}

const paragraphs = Array.from(
  { length: 40 },
  (_, i) => `<p>Paragraph ${i + 1}. ${"The quick brown fox jumps over the lazy dog. ".repeat(6)}</p>`,
).join("");

const article = html(
  `<header id="site-header">Sticky header</header>
   <nav id="side">Pinned only on wide screens</nav>
   <nav id="bottom">Pinned only on narrow screens</nav>
   <h1>Fixture article</h1>
   <p id="js">JavaScript has not run</p>
   ${paragraphs}
   <img id="lazy" loading="lazy" src="/slow-image.svg" width="400" height="200" alt="">
   <p><a href="about#team">About</a> <a href="/file.pdf">PDF</a> <a href="https://example.com/">Elsewhere</a></p>
   <div id="onetrust-consent-sdk">We use cookies</div>
   <script>
     document.getElementById("js").innerHTML = 'JavaScript ran. <a href="/from-js">JS link</a>';
     alert("dialogs must not hang the page");
     window.open("/plain");
   </script>`,
  {
    head: `<title> Fixture article </title><style>
      body { margin: 0; font: 16px sans-serif; }
      #site-header { position: sticky; top: 0; background: navy; color: white; padding: 16px; }
      #onetrust-consent-sdk { position: fixed; inset: auto 0 0 0; padding: 60px; background: crimson; color: white; }
      #side, #bottom { background: gold; padding: 8px; }
      @media (min-width: 900px) { #side { position: fixed; right: 0; top: 80px; } }
      @media (max-width: 899px) { #bottom { position: fixed; left: 0; bottom: 0; } }
    </style>`,
  },
);

const send = (type: string, body: string | Buffer): Handler => (_request, response) => {
  response.writeHead(200, { "content-type": type }).end(body);
};

const links = (...paths: string[]) => paths.map((path) => `<p><a href="${path}">${path}</a></p>`).join("");

/** Every page links to the next ten months, so there is always more to find. */
const calendar: Handler = (request, response) => {
  const month = Number(new URL(request.url ?? "/", "http://fixture").searchParams.get("month"));
  const next = Array.from({ length: 10 }, (_, i) => `/calendar?month=${month + i + 1}`);
  html(`<title>Month ${month}</title>${links(...next)}`)(request, response);
};

const xml = (root: string, entry: string, urls: string[]) =>
  `<?xml version="1.0"?><${root} xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">` +
  urls.map((url) => `<${entry}><loc>${url}</loc></${entry}>`).join("") +
  `</${root}>`;

const routes: Record<string, Handler> = {
  "/": html(
    `<title>Fixture home</title>${links(
      "/article",
      "/plain?utm_source=home#top",
      "/redirect",
      "/leaves-site",
      "/cycle-a",
      "/file.pdf",
      "/missing",
      "/forbidden",
      "/busy-once",
      "/never-loads",
      "/data.json",
      "/photo.jpg",
      "/private/secret",
      "/redirect-to-private",
      "/calendar?month=1",
      "mailto:someone@example.com",
      "https://example.com/",
    )}`,
  ),
  "/robots.txt": (request, response) =>
    send(
      "text/plain",
      `User-agent: *\nDisallow: /private/\n\nSitemap: http://${request.headers.host}/sitemap-index.xml\n`,
    )(request, response),
  "/sitemap-index.xml": (request, response) =>
    send(
      "application/xml",
      xml("sitemapindex", "sitemap", [`http://${request.headers.host}/sitemap.xml.gz`]),
    )(request, response),
  "/sitemap.xml.gz": (request, response) =>
    send("application/gzip", gzipSync(xml("urlset", "url", [`http://${request.headers.host}/only-in-sitemap`])))(
      request,
      response,
    ),
  "/only-in-sitemap": html("<title>Only in sitemap</title><p>Unlinked</p>"),
  "/about": html("<title>About</title><p>About</p>"),
  "/from-js": html("<title>From JS</title><p>Linked by a script</p>"),
  "/cycle-a": html(`<title>A</title>${links("/cycle-b")}`),
  "/cycle-b": html(`<title>B</title>${links("/cycle-a", "/")}`),
  "/private/secret": html("<title>Secret</title><p>Must not be requested by a link</p>"),
  "/redirect-to-private": (_request, response) => response.writeHead(302, { location: "/private/secret" }).end(),
  "/leaves-site": (request, response) => {
    // The same server under another name is a different host.
    const port = request.headers.host?.split(":")[1];
    response.writeHead(302, { location: `http://localhost:${port}/plain` }).end();
  },
  "/calendar": calendar,
  "/article": article,
  "/plain": html("<title>Plain</title><p>Plain page</p>"),
  "/slow-image.svg": (_request, response) => {
    setTimeout(() => {
      response.writeHead(200, { "content-type": "image/svg+xml" });
      response.end('<svg xmlns="http://www.w3.org/2000/svg" width="400" height="200"><rect width="400" height="200" fill="green"/></svg>');
    }, 300);
  },
  "/redirect": (_request, response) => response.writeHead(302, { location: "/plain" }).end(),
  "/script-redirect": html(`<p>Moving</p><script>setTimeout(() => location.replace("/plain"), 50)</script>`),
  "/file.pdf": (_request, response) => response.writeHead(200, { "content-type": "application/pdf" }).end(TINY_PDF),
  "/archive": (_request, response) => response.writeHead(200, { "content-type": "application/zip" }).end("PK"),
  "/data.json": (_request, response) => response.writeHead(200, { "content-type": "application/json" }).end("{}"),
  "/forbidden": html("Forbidden", { status: 403 }),
  "/busy": html("Slow down", { status: 429, headers: { "retry-after": "7" } }),
  "/broken": html("Oops", { status: 500 }),
  "/challenge": html(`<title>Just a moment...</title><form id="challenge-form"></form>`, { status: 503 }),
  // An image that never answers, so the load event never fires.
  "/never-loads": html(`<title>Never loads</title><p>Useful text</p><img src="/hang" width="10" height="10">`),
  "/hidden-image": html(
    `<title>Hidden image</title><p>Text</p><img loading="lazy" src="/hang" width="9" height="9" style="visibility:hidden">`,
  ),
  "/hang": () => undefined,
  // A script that never gives control back.
  "/frozen": html(`<title>Frozen</title><p>Text</p><script>onload = () => setTimeout(() => { for (;;); }, 0)</script>`),
};

export interface FixtureSite {
  /** Every request so far, as "host /path". */
  requests: string[];
  url: (path: string) => string;
  close: () => Promise<void>;
}

/** `overrides` adds or replaces routes for one test. */
export async function startFixtureSite(overrides: Record<string, Handler> = {}): Promise<FixtureSite> {
  const notFound = html("Not found", { status: 404 });
  const requests: string[] = [];
  let busy = true;
  const own: Record<string, Handler> = {
    "/busy-once": (request, response) => {
      const handler = busy ? html("Slow down", { status: 429, headers: { "retry-after": "1" } }) : html("<title>Busy once</title><p>Ready</p>");
      busy = false;
      handler(request, response);
    },
    ...overrides,
  };
  const server = createServer((request, response) => {
    requests.push(`${request.headers.host?.split(":")[0]} ${request.url}`);
    const { pathname } = new URL(request.url ?? "/", "http://fixture");
    (own[pathname] ?? routes[pathname] ?? notFound)(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    requests,
    url: (path) => `http://127.0.0.1:${port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
