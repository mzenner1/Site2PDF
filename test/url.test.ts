import { describe, expect, it } from "vitest";
import { parseStartUrl } from "../src/shared/url.js";

describe("parseStartUrl", () => {
  it.each([
    ["example.com", "https://example.com/"],
    ["  example.com/docs ", "https://example.com/docs"],
    ["example.com:8080/a", "https://example.com:8080/a"],
    ["localhost:3000", "https://localhost:3000/"],
    ["http://example.com", "http://example.com/"],
    ["HTTPS://Example.com/A", "https://example.com/A"],
  ])("accepts %s", (input, expected) => {
    expect(parseStartUrl(input).href).toBe(expected);
  });

  it.each(["", "http://", "ftp://example.com", "file:///etc/passwd", "javascript:alert(1)", "mailto:a@b.co", "https://user:pw@example.com"])(
    "rejects %j",
    (input) => {
      expect(() => parseStartUrl(input)).toThrow();
    },
  );
});
