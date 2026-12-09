import { describe, expect, it } from "vitest";
import { callbackPath, callbackRedirectTo } from "@refref/types";
import { authAppHref, safeRedirectTo, verifiedCallback } from "./redirect-to";

const app = "https://app.example.test";
const authApp = "https://auth.example.test";
const config = {
  appURL: app,
  trustedOrigins: [app, authApp, "http://other.test"],
};
const check = (value: string | undefined) =>
  safeRedirectTo(value, config, authApp);

describe("redirectTo check", () => {
  // The paths of the Console return-path tests, on a trusted origin.
  it.each([
    "/acme-demo/programs",
    "/acme-demo/referrers?page=2&q=a%20b",
    "/acme-demo/programs#rules",
    "/settings/account/profile",
    "/authors",
    "/",
  ])("accepts the path %s on a trusted origin", (path) => {
    expect(check(`${app}${path}`)).toBe(`${app}${path}`);
  });

  it("accepts every origin of the list except the auth app", () => {
    expect(check(`${app}/acme-demo`)).toBe(`${app}/acme-demo`);
    expect(check("http://other.test/programs")).toBe(
      "http://other.test/programs",
    );
  });

  // Each page of the auth app is an auth page: a return to sign-out would
  // end the new session.
  it.each(["/sign-out", "/sign-in", "/callback", "/accept-invitation/inv_1"])(
    "falls back to the webapp root for the auth app page %s",
    (path) => {
      expect(check(`${authApp}${path}`)).toBe(app);
    },
  );

  it("returns the normalized URL that it checked", () => {
    expect(check(`${app}/acme-demo/./x/../programs`)).toBe(
      `${app}/acme-demo/programs`,
    );
    expect(check("HTTPS://APP.EXAMPLE.TEST/acme-demo")).toBe(
      `${app}/acme-demo`,
    );
    expect(check(app)).toBe(`${app}/`);
  });

  // The rejected paths of the Console return-path tests, on a trusted origin.
  it.each([
    "//evil.example",
    "///evil.example",
    "/\\evil.example",
    "\\\\evil.example",
    "/\\/evil.example",
    "/acme-demo//programs",
    "/\t/evil.example",
    "/\n/evil.example",
    "/%2F/evil.example",
    "/%2f%2fevil.example",
    "/%5C/evil.example",
    "/auth",
    "/auth/sign-in",
    "/auth/sign-up?redirectTo=%2Fx",
    "/api/auth/sign-out",
    "/acme-demo/../auth/sign-in",
    "/%2e%2e/auth/sign-in",
    "/x?next=//evil.example",
  ])("falls back to the webapp root for the path %j", (path) => {
    expect(check(`${app}${path}`)).toBe(app);
  });

  it.each([
    undefined,
    "",
    // A relative path: the target must name its origin.
    "/acme-demo/programs",
    "acme-demo/programs",
    // Other origins, schemes, and ports.
    "https://evil.example/acme-demo/programs",
    "https://app.example.test.evil.example/",
    "http://app.example.test/acme-demo",
    "https://app.example.test:8443/acme-demo",
    "https://auth.example.test.evil.example/",
    // User information.
    "https://app.example.test@evil.example/",
    "https://evil.example%2F@app.example.test/",
    "https://user:secret@app.example.test/acme-demo",
    // Protocol-relative values.
    "//evil.example",
    "//app.example.test/acme-demo",
    "\\\\app.example.test/acme-demo",
    "/\\app.example.test/acme-demo",
    // Encoded values.
    "https%3A%2F%2Fapp.example.test%2Facme-demo",
    "https%253A%252F%252Fapp.example.test%252Facme-demo",
    "%2F%2Fevil.example",
    // Values that are not HTTP.
    "http:evil.example",
    "javascript:alert(1)",
    "java\tscript:alert(1)",
    "data:text/html,x",
    "ftp://app.example.test/acme-demo",
    "blob:https://app.example.test/acme-demo",
    "mailto:someone@app.example.test",
    "file:///etc/passwd",
    // Control characters around a trusted URL.
    `\u0000${app}/acme-demo`,
    `${app}/acme-demo\n`,
  ])("falls back to the webapp root for %j", (value) => {
    expect(check(value)).toBe(app);
  });
});

describe("callback path", () => {
  const target = `${app}/acme-demo/referrers?page=2&q=a%20b&name=Zoë#rules`;

  it("carries redirectTo to the callback page", () => {
    const url = new URL(callbackPath(target), authApp);
    expect(url.pathname).toBe("/callback");
    expect(callbackRedirectTo(url.searchParams.get("redirectTo") ?? "")).toBe(
      target,
    );
    expect(callbackPath(undefined)).toBe("/callback");
  });

  // A plain URL is not base64url, and "_-_-_" has a length that no
  // base64url value has.
  it.each([undefined, "", `${app}/acme-demo`, "%2F%2F", "_-_-_"])(
    "falls back to the webapp root for the callback value %j",
    (value) => {
      expect(check(callbackRedirectTo(value))).toBe(app);
    },
  );
});

describe("email verification pages", () => {
  it("opens only a callback page of the auth app after a verification", () => {
    for (const page of [
      "/callback?redirectTo=abc",
      "/accept-invitation/inv_abc?email=a%40b.test",
    ])
      expect(verifiedCallback(`${authApp}${page}`, authApp)).toBe(
        `${authApp}${page}`,
      );
    // A sign-in page sends a relative callback URL.
    expect(verifiedCallback("/callback?redirectTo=abc", authApp)).toBe(
      `${authApp}/callback?redirectTo=abc`,
    );
    for (const value of [
      undefined,
      "/",
      "//evil.test/callback",
      "/sign-out",
      `${app}/callback`,
      `${authApp}/sign-out`,
      "not a url",
    ])
      expect(verifiedCallback(value, authApp)).toBeUndefined();
  });

  it("sends a destination outside the auth app through the callback page", () => {
    const current = { pathname: "/sign-in", search: "" };
    const to = `${app}/acme-demo`;
    expect(authAppHref(to, current)).toBe(callbackPath(to));
    expect(authAppHref("//evil.test/x", current)).toBe(
      callbackPath("//evil.test/x"),
    );
  });

  it("keeps the query of the current page on a page without one", () => {
    const current = { pathname: "/sign-in", search: "?redirectTo=x&email=e" };
    expect(authAppHref("/sign-up", current)).toBe(
      "/sign-up?redirectTo=x&email=e",
    );
    expect(authAppHref("/sign-up", { pathname: "/sign-in", search: "" })).toBe(
      "/sign-up",
    );
  });

  it("keeps the redirectTo of the current page on a page with a query", () => {
    const current = { pathname: "/sign-in", search: "?redirectTo=x&email=e" };
    expect(authAppHref("/check-email?redirectTo=y", current)).toBe(
      "/check-email?redirectTo=y",
    );
    expect(authAppHref("/reset-password?a=1", current)).toBe(
      "/reset-password?a=1&redirectTo=x",
    );
  });
});
