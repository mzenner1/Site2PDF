import type { AddressCheck } from "./address.js";

export interface FetchOptions {
  userAgent: string;
  signal: AbortSignal;
  checkAddress: AddressCheck;
  timeoutMs?: number;
}

/** Plain requests for robots.txt and sitemaps. Pages always go through the browser. */
export async function fetchFile(url: string, options: FetchOptions): Promise<Response> {
  const { userAgent, signal, checkAddress, timeoutMs = 20_000 } = options;
  await requireAllowed(url, checkAddress);
  const response = await fetch(url, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
  if (response.redirected) {
    try {
      await requireAllowed(response.url, checkAddress);
    } catch (error) {
      await response.body?.cancel();
      throw error;
    }
  }
  return response;
}

async function requireAllowed(url: string, checkAddress: AddressCheck): Promise<void> {
  const refusal = await checkAddress(url);
  if (refusal) throw new Error(refusal);
}

/** Yields the body and stops quietly at the limit. */
export async function* readUpTo(chunks: AsyncIterable<Uint8Array>, maxBytes: number): AsyncGenerator<Uint8Array> {
  let total = 0;
  for await (const chunk of chunks) {
    yield chunk.subarray(0, maxBytes - total);
    total += chunk.byteLength;
    if (total >= maxBytes) return;
  }
}
