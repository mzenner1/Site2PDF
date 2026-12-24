import { useCallback, useEffect, useRef, useState } from "react";

const POLL_MS = 1_000;

interface Polled<T> {
  data: T | undefined;
  error: unknown;
  /** Loads again now, for example after a change. */
  refresh: () => void;
}

/**
 * Loads data, then again every second while `isLive` says it can still change. Requests never
 * overlap. A failed request keeps the last data and tries again.
 * `load` must be stable (useCallback); a new one starts over.
 */
export function usePolling<T>(load: (signal: AbortSignal) => Promise<T>, isLive: (data: T) => boolean): Polled<T> {
  const [data, setData] = useState<T>();
  const [error, setError] = useState<unknown>();
  const [round, setRound] = useState(0);
  const isLiveRef = useRef(isLive);
  useEffect(() => {
    isLiveRef.current = isLive;
  });

  useEffect(() => {
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const run = async () => {
      let again = true;
      try {
        const next = await load(abort.signal);
        if (abort.signal.aborted) return;
        setData(next);
        setError(undefined);
        again = isLiveRef.current(next);
      } catch (problem) {
        if (abort.signal.aborted) return;
        setError(problem);
      }
      if (again) timer = setTimeout(() => void run(), POLL_MS);
    };
    void run();
    return () => {
      abort.abort();
      clearTimeout(timer);
    };
  }, [load, round]);

  return { data, error, refresh: useCallback(() => setRound((value) => value + 1), []) };
}

/** The part of the address after "#". It needs no support from the server. */
export function useRoute(): string {
  const [route, setRoute] = useState(() => window.location.hash.slice(1));
  useEffect(() => {
    const update = () => setRoute(window.location.hash.slice(1));
    window.addEventListener("hashchange", update);
    return () => window.removeEventListener("hashchange", update);
  }, []);
  return route;
}

/** Sets the tab title and moves focus to the heading, so that screen readers announce a new screen. */
export function useScreenHeading(title: string) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    document.title = `${title} · Site to PDF`;
  }, [title]);
  useEffect(() => heading.current?.focus(), []);
  return heading;
}

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
