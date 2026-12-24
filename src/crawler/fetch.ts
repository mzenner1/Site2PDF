export interface FetchOptions {
  userAgent: string;
  signal: AbortSignal;
  timeoutMs?: number;
}

/** Plain requests for robots.txt and sitemaps. Pages always go through the browser. */
export function fetchFile(url: string, { userAgent, signal, timeoutMs = 20_000 }: FetchOptions): Promise<Response> {
  return fetch(url, {
    headers: { "user-agent": userAgent },
    signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
  });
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
