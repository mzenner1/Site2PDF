import path from "node:path";
import { parseArgs } from "node:util";
import { openBrowser } from "../src/renderer/browser.js";
import { renderPage, type Refusal } from "../src/renderer/render-page.js";
import { readConfig } from "../src/server/config.js";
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
  const { checkAddress } = readConfig();
  const refusal = await checkAddress(url);
  if (refusal) throw new Error(refusal);
  const accept = async (finalUrl: string): Promise<Refusal | undefined> => {
    const error = await checkAddress(finalUrl);
    return error === undefined ? undefined : { kind: "failed", error, retryable: false };
  };
  const settings = renderSettingsSchema.parse({
    paperSize: values.paper,
    orientation: values.landscape ? "landscape" : undefined,
    mediaType: values.media,
    cleanOverlays: !values["keep-overlays"],
  });

  const file = path.resolve(values.out);
  const session = await openBrowser();
  try {
    const result = await renderPage(session.context, { url, file, settings, accept });
    if (result.kind === "saved") {
      console.log(`Saved ${file} (${Math.ceil(result.bytes / 1024)} KB)`);
      console.log(`Title: ${result.title || "(none)"}\nLinks found: ${result.links.length}`);
    } else {
      console.error(`Not saved (${result.kind}): ${result.error}`);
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
