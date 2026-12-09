import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearAllData, getUserByEmail, type User } from "@/lib/state";

const { registerAcmeSignup } = vi.hoisted(() => ({
  registerAcmeSignup: vi.fn<(user: User) => Promise<void>>(),
}));
vi.mock("@/lib/refref-server", () => ({ registerAcmeSignup }));
import { POST } from "./route";

const email = "new-user@example.test";
const signup = () =>
  POST(
    new NextRequest("http://127.0.0.1:43210/api/signup", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ name: "New User", email, password: "password" }),
    }),
  );

beforeEach(() => {
  clearAllData();
  registerAcmeSignup.mockReset();
});
afterEach(() => vi.restoreAllMocks());

it("registers the signup of the new user", async () => {
  expect((await signup()).status).toBe(201);
  expect(registerAcmeSignup).toHaveBeenCalledWith(getUserByEmail(email));
});
