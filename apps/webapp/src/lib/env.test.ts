import { describe, expect, it } from "vitest";
import { webappConfigFromEnv } from "./env";

describe("build-time configuration", () => {
  it("uses the local services without build variables", () => {
    expect(webappConfigFromEnv({})).toEqual({
      coreURL: "http://localhost:3004",
      apiURL: "http://localhost:3001",
      authAppURL: "http://localhost:3006",
      referURL: "http://localhost:3002",
      assetsURL: "http://localhost:3005",
      signInMethods: { password: true },
    });
  });

  it("reads an empty value as unset", () => {
    expect(
      webappConfigFromEnv({
        VITE_CORE_URL: "",
        VITE_API_URL: "",
        VITE_AUTH_APP_URL: "",
        VITE_REFER_URL: "",
        VITE_ASSETS_URL: "",
        VITE_ENABLE_PASSWORD_AUTH: "",
      }),
    ).toEqual(webappConfigFromEnv({}));
  });

  it("reads the service URLs and the sign-in methods", () => {
    expect(
      webappConfigFromEnv({
        VITE_CORE_URL: "https://core.example.test",
        VITE_API_URL: "https://api.example.test",
        VITE_AUTH_APP_URL: "https://auth.example.test",
        VITE_REFER_URL: "https://refer.example.test",
        VITE_ASSETS_URL: "http://127.0.0.1:3005",
        VITE_ENABLE_PASSWORD_AUTH: "false",
      }),
    ).toMatchObject({
      coreURL: "https://core.example.test",
      apiURL: "https://api.example.test",
      authAppURL: "https://auth.example.test",
      referURL: "https://refer.example.test",
      assetsURL: "http://127.0.0.1:3005",
      signInMethods: { password: false },
    });
  });

  it("refuses a flag that is not true or false", () => {
    expect(() =>
      webappConfigFromEnv({ VITE_ENABLE_PASSWORD_AUTH: "yes" }),
    ).toThrow("VITE_ENABLE_PASSWORD_AUTH must be true or false");
  });

  it.each([
    "core",
    "https://core.example.test/",
    "https://core.example.test/api",
    "ftp://core.example.test",
  ])("refuses %s, which is not an HTTP(S) origin", (value) => {
    for (const name of [
      "VITE_CORE_URL",
      "VITE_API_URL",
      "VITE_AUTH_APP_URL",
      "VITE_REFER_URL",
      "VITE_ASSETS_URL",
    ] as const)
      expect(() => webappConfigFromEnv({ [name]: value })).toThrow(
        `${name} must be an HTTP(S) origin`,
      );
  });
});
