import { createWriteStream } from "node:fs";
import { open, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream } from "node:stream/web";
import type { Download, Page } from "playwright";

export class FileTooLargeError extends Error {
  constructor(limit: number) {
    super(`The PDF is larger than ${Math.round(limit / 1024 / 1024)} MB.`);
  }
}

/** Saves a file that Chromium chose to download. Returns false if it is not a PDF. */
export async function saveDownload(download: Download, file: string, maxBytes: number): Promise<boolean> {
  await download.saveAs(file);
  if ((await stat(file)).size > maxBytes) throw new FileTooLargeError(maxBytes);
  return isPdf(file);
}

/**
 * Saves a PDF that Chromium opened in its viewer. The viewer does not expose the original bytes,
 * so request the file again with the same identity and stream it to disk.
 */
export async function fetchOriginal(page: Page, file: string, maxBytes: number, ms: number): Promise<boolean> {
  const url = page.url();
  const cookies = await page.context().cookies(url);
  const userAgent = await page.evaluate(() => navigator.userAgent);
  const signal = AbortSignal.timeout(ms);
  const response = await fetch(url, {
    redirect: "error",
    signal,
    headers: {
      "user-agent": userAgent,
      ...(cookies.length > 0 && { cookie: cookies.map((c) => `${c.name}=${c.value}`).join("; ") }),
    },
  });
  if (!response.ok || !response.body) throw new Error(`The PDF could not be downloaded (${response.status}).`);
  // The DOM and Node typings for this same stream disagree.
  const body = Readable.fromWeb(response.body as ReadableStream<Uint8Array>);
  await pipeline(body, limitBytes(maxBytes), createWriteStream(file), { signal });
  return isPdf(file);
}

function limitBytes(maxBytes: number) {
  return async function* (chunks: AsyncIterable<Uint8Array>) {
    let total = 0;
    for await (const chunk of chunks) {
      total += chunk.byteLength;
      if (total > maxBytes) throw new FileTooLargeError(maxBytes);
      yield chunk;
    }
  };
}

/** The PDF format allows the header to start anywhere in the first 1,024 bytes. */
async function isPdf(file: string): Promise<boolean> {
  const handle = await open(file);
  try {
    const { buffer, bytesRead } = await handle.read(Buffer.alloc(1024), 0, 1024, 0);
    return buffer.subarray(0, bytesRead).includes("%PDF-");
  } finally {
    await handle.close();
  }
}
