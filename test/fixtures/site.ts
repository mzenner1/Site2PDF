import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

export const TINY_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 200]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

function html(body: string, options: { status?: number; headers?: Record<string, string>; head?: string } = {}): Handler {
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

const routes: Record<string, Handler> = {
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
  url(path: string): string;
  close(): Promise<void>;
}

export async function startFixtureSite(): Promise<FixtureSite> {
  const notFound = html("Not found", { status: 404 });
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? "/", "http://fixture");
    (routes[pathname] ?? notFound)(request, response);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: (path) => `http://127.0.0.1:${port}${path}`,
    close: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
