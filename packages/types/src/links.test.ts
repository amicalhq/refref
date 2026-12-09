import { describe, expect, it } from "vitest";
import { allowedDestination, vanityLinkUrl } from "./links";

const origins = ["https://acme.com", "https://app.acme.com/welcome?x=1"];

describe("allowedDestination", () => {
  it("accepts a page on an allowed origin", () => {
    expect(
      allowedDestination("https://acme.com/pricing?plan=pro#top", origins),
    ).toBe("https://acme.com/pricing?plan=pro#top");
    expect(allowedDestination("https://APP.acme.com/x", origins)).toBe(
      "https://app.acme.com/x",
    );
    expect(allowedDestination("https://acme.com:443/", origins)).toBe(
      "https://acme.com/",
    );
  });

  it.each([
    "https://evil.com/",
    "https://acme.com.evil.com/",
    "https://evilacme.com/",
    "https://sub.acme.com/",
    "https://acme.com@evil.com/",
    "https://user:pass@acme.com/",
    "http://acme.com/",
    "https://acme.com:8443/",
    "https://acme.com./",
    "//evil.com/",
    "\\\\evil.com/",
    "https:\\\\evil.com/",
    "https:/\\evil.com/",
    "https://evil.com\\@acme.com/",
    "https://acme.com:443@evil.com/",
    "https://acme.com%40evil.com/",
    "https://acme.com:80/",
    "/pricing",
    "javascript:alert(1)",
    "data:text/html,hi",
    "ftp://acme.com/",
    " https://evil.com",
    "https://xn--acme-9qa.com/",
    "not a url",
    `https://acme.com/${"a".repeat(2048)}`,
  ])("refuses %s", (candidate) => {
    expect(allowedDestination(candidate, origins)).toBeNull();
  });

  it("keeps a backslash after the host inside the allowed origin", () => {
    expect(allowedDestination("https://acme.com\\@evil.com", origins)).toBe(
      "https://acme.com/@evil.com",
    );
  });

  it("accepts http only for an http origin", () => {
    expect(
      allowedDestination("http://localhost:3000/a", ["http://localhost:3000"]),
    ).toBe("http://localhost:3000/a");
  });

  it("ignores an origin that is not HTTP(S)", () => {
    expect(
      allowedDestination("https://acme.com/", ["javascript:x", "bad"]),
    ).toBeNull();
  });
});

describe("link URLs", () => {
  it("builds a vanity link on the redirect origin", () => {
    expect(vanityLinkUrl("https://refer.example.com/", "acme", "summer")).toBe(
      "https://refer.example.com/acme/summer",
    );
  });
});
