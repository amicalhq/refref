import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllData, createSession, createUser } from "@/lib/state";

const session = vi.hoisted(() => ({ id: "" }));
vi.mock("next/headers", () => ({
  cookies: () => Promise.resolve({ get: () => ({ value: session.id }) }),
}));
vi.mock("@/lib/refref-server", async (original) => ({
  ...(await original<typeof import("@/lib/refref-server")>()),
  registerAcmeSignup: vi.fn(),
  recordDemoPayment: vi.fn(),
}));
import { POST as login } from "./login/route";
import { POST as purchase } from "./purchase/route";
import { POST as signup } from "./signup/route";

const routes = { login, purchase, signup };

beforeEach(() => {
  clearAllData();
  session.id = createSession(
    createUser("buyer@example.test", "password", "Buyer").id,
  ).id;
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

it.each(Object.entries(routes))(
  "/api/%s returns 400 for an empty or malformed JSON body",
  async (path, post) => {
    for (const body of ["", "{"]) {
      const response = await post(
        new NextRequest(`http://127.0.0.1:43210/api/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body,
        }),
      );
      expect(response.status).toBe(400);
    }
  },
);
