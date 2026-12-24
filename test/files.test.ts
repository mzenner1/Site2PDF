import { expect, it } from "vitest";
import { pageFileName } from "../src/crawler/files.js";

it.each([
  [1, "https://example.com/", "0001-home.pdf"],
  [2, "https://example.com/About-Us/", "0002-about-us.pdf"],
  [3, "https://example.com/docs/intro.html?x=1", "0003-docs-intro.pdf"],
  [4, "https://example.com/files/Report.PDF", "0004-files-report.pdf"],
  [5, "https://example.com/caf%C3%A9", "0005-cafe.pdf"],
  [6, "https://example.com/%E6%97%A5%E6%9C%AC", "0006-page.pdf"],
  [7, "https://example.com/%E0%A4%A", "0007-e0-a4-a.pdf"],
  [8, "https://example.com/..%2F..%2Fetc%2Fpasswd", "0008-etc-passwd.pdf"],
  [12345, "https://example.com/a", "12345-a.pdf"],
])("%i %s", (sequence, url, expected) => {
  expect(pageFileName(sequence, url)).toBe(expected);
});

it("limits the name to 80 characters before the extension", () => {
  const name = pageFileName(1, `https://example.com/${"word-".repeat(40)}`);
  expect(name).toMatch(/^[a-z0-9-]{1,80}\.pdf$/);
  expect(name).not.toContain("-.pdf");
});
