import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

const toast = vi.hoisted(() => ({ error: vi.fn() }));
vi.mock("@refref/ui/components/toast", () => ({ toast }));

import { ConsoleError } from "./console-client";
import { queryClient } from "./query-client";

const assign = vi.fn();
const page = "http://localhost:3000/acme/referrers?page=2";
vi.stubGlobal("window", { location: { href: page, assign } });
afterAll(() => vi.unstubAllGlobals());

const failQuery = (error: Error) =>
  queryClient
    .fetchQuery({
      queryKey: ["test", error.message],
      queryFn: () => Promise.reject(error),
      retry: false,
    })
    .catch(() => undefined);
const failMutation = (error: Error, onError?: () => void) =>
  queryClient
    .getMutationCache()
    .build(queryClient, {
      mutationFn: () => Promise.reject(error),
      onError,
    })
    .execute(undefined)
    .catch(() => undefined);

describe("global error handling", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
  });

  it("opens the sign-in page of the auth app with the page as return URL on 401", async () => {
    await failQuery(new ConsoleError(401, "AUTH_REQUIRED", "Sign in."));
    await failMutation(new ConsoleError(401, "AUTH_REQUIRED", "Sign in."));
    const signIn = `http://localhost:3006/sign-in?redirectTo=${encodeURIComponent(page)}`;
    expect(assign.mock.calls).toEqual([[signIn], [signIn]]);
  });

  it("shows the message of a role error", async () => {
    await failQuery(
      new ConsoleError(403, "FORBIDDEN", "Workspace owner or admin required."),
    );
    expect(toast.error).toHaveBeenCalledWith(
      "Workspace owner or admin required.",
    );
  });

  it("leaves a role error of a mutation to its own error handler", async () => {
    const onError = vi.fn();
    await failMutation(
      new ConsoleError(403, "FORBIDDEN", "Workspace owner or admin required."),
      onError,
    );
    expect(onError).toHaveBeenCalledOnce();
    expect(toast.error).not.toHaveBeenCalled();
    await failMutation(new ConsoleError(403, "FORBIDDEN", "Not allowed."));
    expect(toast.error).toHaveBeenCalledWith("Not allowed.");
  });

  it("leaves other errors to the page", async () => {
    await failQuery(new ConsoleError(404, "NOT_FOUND", "Project not found."));
    await failQuery(new TypeError("Failed to fetch"));
    expect(assign).not.toHaveBeenCalled();
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("repeats only a network or server failure", () => {
    const retry = queryClient.getDefaultOptions().queries?.retry;
    if (typeof retry !== "function") throw new Error("No retry function");
    expect(retry(0, new ConsoleError(404, "NOT_FOUND", "Not found."))).toBe(
      false,
    );
    expect(
      retry(0, new ConsoleError(503, "INTERNAL_SERVER_ERROR", "Unavailable.")),
    ).toBe(true);
    // A browser rejects a fetch with a TypeError when the network fails.
    expect(retry(0, new TypeError("Failed to fetch"))).toBe(true);
    expect(retry(3, new TypeError("Failed to fetch"))).toBe(false);
    // A response that does not match its contract, and a client error.
    expect(retry(0, new z.ZodError([]))).toBe(false);
    expect(
      retry(0, new Error("project.get needs the path parameter projectId")),
    ).toBe(false);
  });
});
