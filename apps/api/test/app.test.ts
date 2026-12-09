import { expect, it, vi } from "vitest";
import { createDb } from "@refref/coredb";
import { buildApp } from "../src/app.js";
import { parseEnv } from "../src/env.js";
import { silentProductionEnv } from "./utils/env.js";

// The real getAuth, with its calls recorded.
const { getAuth } = vi.hoisted(() => ({ getAuth: vi.fn() }));
vi.mock("@refref/auth", async (importOriginal) => {
  const auth = await importOriginal<typeof import("@refref/auth")>();
  getAuth.mockImplementation(auth.getAuth);
  return { ...auth, getAuth };
});

it("starts no referral worker", async () => {
  const db = createDb("mock-url");
  // A worker pass starts with Project discovery.
  const findProjects = vi.spyOn(db.query.project, "findMany");
  const app = await buildApp({ env: silentProductionEnv, db });
  await app.ready();
  await app.close();
  expect(findProjects).not.toHaveBeenCalled();
});

it("builds the Better Auth configuration of core", async () => {
  getAuth.mockClear();
  const env = parseEnv({
    NODE_ENV: "test",
    LOG_LEVEL: "silent",
    DATABASE_URL: "postgresql://mock:mock@localhost:5432/mock",
    APP_URL: "https://app.example.test",
    CORE_URL: "https://core.example.test",
    AUTH_APP_URL: "https://auth.example.test",
    AUTH_COOKIE_SAME_SITE: "none",
    ENABLED_SOCIAL_AUTH: "google",
    GOOGLE_CLIENT_ID: "google-id",
    GOOGLE_CLIENT_SECRET: "google-secret",
  });
  const app = await buildApp({ env, db: createDb("mock-url") });
  await app.close();
  expect(getAuth).toHaveBeenCalledOnce();
  expect(getAuth.mock.calls[0]?.[0]).toMatchObject({
    baseURL: "https://core.example.test",
    linkBaseURL: "https://auth.example.test",
    trustedOrigins: ["https://app.example.test", "https://auth.example.test"],
    alwaysCheckOrigin: true,
    cookieSameSite: "none",
    enablePasswordAuth: true,
    enabledSocialAuth: ["google"],
    google: { clientId: "google-id", clientSecret: "google-secret" },
  });
});

it.each([
  { trustProxy: undefined, ip: "169.254.1.1" },
  { trustProxy: "true", ip: "198.51.100.9" },
])(
  "TRUST_PROXY=$trustProxy: the client IP is $ip",
  async ({ trustProxy, ip }) => {
    const app = await buildApp({
      env: parseEnv({
        NODE_ENV: "test",
        LOG_LEVEL: "silent",
        DATABASE_URL: "postgresql://mock:mock@localhost:5432/mock",
        TRUST_PROXY: trustProxy,
      }),
      db: createDb("mock-url"),
    });
    app.get("/ip-probe", async (request) => ({ ip: request.ip }));
    const response = await app.inject({
      method: "GET",
      url: "/ip-probe",
      remoteAddress: "169.254.1.1",
      headers: { "x-forwarded-for": "198.51.100.9" },
    });
    expect(response.json()).toEqual({ ip });
    await app.close();
  },
);

it("mounts no Better Auth handler", async () => {
  const app = await buildApp({
    env: silentProductionEnv,
    db: createDb("mock-url"),
  });
  for (const [method, url] of [
    ["GET", "/api/auth/get-session"],
    ["POST", "/api/auth/sign-in/email"],
  ] as const) {
    const response = await app.inject({
      method,
      url,
      headers: { origin: silentProductionEnv.APP_URL },
      payload:
        method === "POST"
          ? { email: "user@example.test", password: "password-value" }
          : undefined,
    });
    expect(response.statusCode).toBe(404);
    expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  }
  await app.close();
});

it("registers no /apps/v1 route", async () => {
  const app = await buildApp({
    env: silentProductionEnv,
    db: createDb("mock-url"),
  });
  const response = await app.inject({
    method: "GET",
    url: "/apps/v1/projects",
  });
  expect(response.statusCode).toBe(404);
  expect(response.json()).toMatchObject({ error: { code: "NOT_FOUND" } });
  await app.close();
});
