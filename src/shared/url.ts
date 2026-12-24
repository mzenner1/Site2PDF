export class InvalidUrlError extends Error {}

/** Turns what a person typed into a URL. Adds https:// when the scheme is missing. */
export function parseStartUrl(input: string): URL {
  const text = input.trim();
  // "example.com:8080" has no scheme, but "mailto:a@b.c" does; only a port may follow a bare host.
  const hasScheme = /^[a-z][a-z0-9+.-]*:(?!\d+(?:[/?#]|$))/i.test(text);
  let url: URL;
  try {
    url = new URL(hasScheme ? text : `https://${text}`);
  } catch {
    throw new InvalidUrlError("That is not a valid web address.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new InvalidUrlError("Only http and https addresses are supported.");
  }
  if (url.username || url.password) {
    throw new InvalidUrlError("Addresses containing a username or password are not allowed.");
  }
  return url;
}
