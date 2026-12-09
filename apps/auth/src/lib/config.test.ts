import { describe, expect, it } from "vitest";
import { authAppConfigFromEnv, coreURLFromEnv } from "./config";

describe("build-time configuration", () => {
  it("uses the defaults of core without build variables", () => {
    expect(authAppConfigFromEnv({})).toEqual({
      signInMethods: { password: true },
      appURL: "http://localhost:3000",
      trustedOrigins: ["http://localhost:3000"],
    });
  });

  it("reads an empty value as unset", () => {
    expect(
      authAppConfigFromEnv({
        VITE_APP_URL: "",
        VITE_TRUSTED_ORIGINS: "",
        VITE_ENABLE_PASSWORD_AUTH: "",
      }),
    ).toEqual(authAppConfigFromEnv({}));
  });

  it("reads the sign-in methods, the webapp root, and the app origins", () => {
    expect(
      authAppConfigFromEnv({
        VITE_APP_URL: "https://app.example.test",
        VITE_TRUSTED_ORIGINS:
          "https://app.example.test, https://auth.example.test,,",
        VITE_ENABLE_PASSWORD_AUTH: "false",
      }),
    ).toEqual({
      signInMethods: { password: false },
      appURL: "https://app.example.test",
      trustedOrigins: ["https://app.example.test", "https://auth.example.test"],
    });
  });

  it("uses the webapp root as the origin list without VITE_TRUSTED_ORIGINS", () => {
    expect(
      authAppConfigFromEnv({ VITE_APP_URL: "https://app.example.test" })
        .trustedOrigins,
    ).toEqual(["https://app.example.test"]);
  });

  it("refuses a flag that is not true or false", () => {
    expect(() =>
      authAppConfigFromEnv({ VITE_ENABLE_PASSWORD_AUTH: "yes" }),
    ).toThrow("VITE_ENABLE_PASSWORD_AUTH must be true or false");
  });

  // Core refuses the same values: a redirectTo target never equals an origin
  // with a path or a trailing slash.
  it.each([
    "app",
    "https://app.example.test/",
    "https://app.example.test/console",
    "ftp://app.example.test",
    "javascript:alert(1)",
  ])("refuses %s, which is not an HTTP(S) origin", (value) => {
    expect(() => authAppConfigFromEnv({ VITE_APP_URL: value })).toThrow(
      "VITE_APP_URL must be an HTTP(S) origin",
    );
    expect(() =>
      authAppConfigFromEnv({
        VITE_TRUSTED_ORIGINS: `https://app.example.test,${value}`,
      }),
    ).toThrow("VITE_TRUSTED_ORIGINS must be an HTTP(S) origin");
    expect(() => coreURLFromEnv({ VITE_CORE_URL: value })).toThrow(
      "VITE_CORE_URL must be an HTTP(S) origin",
    );
  });

  it("reads the core URL, with the local core as default", () => {
    expect(coreURLFromEnv({})).toBe("http://localhost:3004");
    expect(coreURLFromEnv({ VITE_CORE_URL: "" })).toBe("http://localhost:3004");
    expect(coreURLFromEnv({ VITE_CORE_URL: "http://127.0.0.1:3104" })).toBe(
      "http://127.0.0.1:3104",
    );
  });
});
