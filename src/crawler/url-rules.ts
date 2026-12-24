import type { JobSettings } from "../shared/settings.js";

const TRACKING_PARAMETER = /^(utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid)$/i;

/**
 * The one form of a URL used for comparing and queueing (SPEC 4.2).
 * Returns undefined for anything that is not a plain http or https address.
 */
export function normalizeUrl(input: string, base?: string): string | undefined {
  let url: URL;
  try {
    url = new URL(input, base);
  } catch {
    return undefined;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return undefined;
  if (url.username || url.password) return undefined;
  url.hash = "";
  url.search = normalizeQuery(url.search);
  return url.href;
}

/** Works on the raw text, because URLSearchParams would re-encode values and change "?a" to "?a=". */
function normalizeQuery(search: string): string {
  return search
    .slice(1)
    .split("&")
    .filter((part) => part !== "" && !TRACKING_PARAMETER.test(parameterName(part)))
    .map((part) => ({ part, name: parameterName(part) }))
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(({ part }) => part)
    .join("&");
}

function parameterName(part: string): string {
  const name = part.split("=", 1)[0] ?? "";
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

const withoutWww = (host: string) => host.replace(/^www\./, "");

/** Whether a URL belongs to the job. Depth is checked separately, because it is a limit, not a filter. */
export type ScopeCheck = (url: string) => boolean;

/** `siteUrl` is the start page's address after redirects. */
export function createScope(
  siteUrl: string,
  settings: Pick<JobSettings, "includeSubdomains" | "pathPrefix" | "excludePatterns">,
): ScopeCheck {
  const siteHost = withoutWww(new URL(siteUrl).host);
  const prefix = settings.pathPrefix && new URL(settings.pathPrefix.replace(/^\/+/, "/"), siteUrl).pathname.replace(/\/+$/, "");
  const excluded = settings.excludePatterns.map(wildcardToRegExp);

  return (input) => {
    const url = new URL(input);
    const host = withoutWww(url.host);
    if (host !== siteHost && !(settings.includeSubdomains && host.endsWith(`.${siteHost}`))) return false;
    if (prefix && url.pathname !== prefix && !url.pathname.startsWith(`${prefix}/`)) return false;
    return !excluded.some((pattern) => pattern.test(url.pathname + url.search));
  };
}

/** The pattern must match the whole path and query. `*` matches anything, including `/`. */
function wildcardToRegExp(pattern: string): RegExp {
  const parts = pattern.split(/\*+/).map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"));
  return new RegExp(`^${parts.join(".*")}$`);
}

const FILE_EXTENSIONS = new Set(
  (
    "jpg jpeg png gif webp avif svg ico bmp tif tiff heic " +
    "mp4 m4v webm mov avi mkv wmv flv mpg mpeg ogv " +
    "mp3 wav ogg oga m4a flac aac wma " +
    "zip gz tgz tar rar 7z bz2 xz dmg iso exe msi deb rpm apk " +
    "woff woff2 ttf otf eot " +
    "js mjs css map"
  ).split(" "),
);

/** Links that are obviously media, archives, fonts, scripts, or stylesheets. PDFs are not included. */
export function isFileLink(input: string): boolean {
  const extension = /\.([a-z0-9]+)$/i.exec(new URL(input).pathname)?.[1];
  return extension !== undefined && FILE_EXTENSIONS.has(extension.toLowerCase());
}

const MAX_URL_LENGTH = 2_000;
const MAX_SEGMENT_REPEATS = 3;
const MAX_QUERY_VARIATIONS = 50;

/** Detects endless URL spaces (SPEC 4.4). Call it once per distinct URL, since it counts variations. */
export function createTrapDetector(): (url: string) => string | undefined {
  const variations = new Map<string, number>();
  return (input) => {
    if (input.length > MAX_URL_LENGTH) return `The address is longer than ${MAX_URL_LENGTH} characters.`;
    const url = new URL(input);
    const repeats = new Map<string, number>();
    for (const segment of url.pathname.split("/")) {
      if (!segment) continue;
      const count = (repeats.get(segment) ?? 0) + 1;
      if (count > MAX_SEGMENT_REPEATS) return "The address repeats the same folder over and over.";
      repeats.set(segment, count);
    }
    if (url.search) {
      const path = url.origin + url.pathname;
      const count = variations.get(path) ?? 0;
      if (count >= MAX_QUERY_VARIATIONS) return `More than ${MAX_QUERY_VARIATIONS} variations of the same page.`;
      variations.set(path, count + 1);
    }
    return undefined;
  };
}
