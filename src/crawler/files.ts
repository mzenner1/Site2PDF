const MAX_NAME_LENGTH = 80;

/** "0002-about-us.pdf". Contains only a-z, 0-9, and "-", so it is safe on every system. */
export function pageFileName(sequence: number, url: string): string {
  const number = String(sequence).padStart(4, "0");
  const slug = slugify(url).slice(0, MAX_NAME_LENGTH - number.length - 1).replace(/-+$/, "");
  return `${number}-${slug}.pdf`;
}

function slugify(url: string): string {
  const { pathname } = new URL(url);
  if (pathname === "/") return "home";
  let text = pathname;
  try {
    text = decodeURIComponent(pathname);
  } catch {
    // Malformed escapes are kept as they are; the cleanup below removes the percent signs.
  }
  return (
    text
      .replace(/\.(html?|php|aspx?|jsp|pdf)$/i, "")
      .normalize("NFKD")
      .replace(/\p{Mark}/gu, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "page"
  );
}
