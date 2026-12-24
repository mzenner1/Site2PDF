import path from "node:path";
import { parseArgs } from "node:util";
import { openBrowser } from "../src/renderer/browser.js";
import { renderPage } from "../src/renderer/render-page.js";
import { renderSettingsSchema } from "../src/shared/settings.js";
import { parseStartUrl } from "../src/shared/url.js";

const USAGE = `Usage: npm run pdf -- <url> [options]
  --out <file>        default data/page.pdf
  --paper <size>      Letter or A4
  --landscape
  --media <type>      screen or print
  --keep-overlays     leave cookie banners and fixed headers alone`;

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      out: { type: "string", default: "data/page.pdf" },
      paper: { type: "string" },
      landscape: { type: "boolean" },
      media: { type: "string" },
      "keep-overlays": { type: "boolean" },
    },
  });
  const [input] = positionals;
  if (!input) throw new Error(USAGE);
  const url = parseStartUrl(input).href;
  const settings = renderSettingsSchema.parse({
    paperSize: values.paper,
    orientation: values.landscape ? "landscape" : undefined,
    mediaType: values.media,
    cleanOverlays: !values["keep-overlays"],
  });

  const file = path.resolve(values.out);
  const session = await openBrowser();
  try {
    const result = await renderPage(session.context, { url, file, settings });
    if (result.kind === "saved") {
      console.log(`Saved ${file} (${Math.ceil(result.bytes / 1024)} KB)`);
      console.log(`Title: ${result.title || "(none)"}\nLinks found: ${result.links.length}`);
    } else {
      const why = result.kind === "skipped" ? "This address is not a web page or PDF." : result.error;
      console.error(`Not saved (${result.kind}): ${why}`);
      process.exitCode = 1;
    }
    for (const warning of result.warnings) console.warn(`Warning: ${warning}`);
  } finally {
    await session.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
