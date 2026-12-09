// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import type { BridgeMessage } from "./bridge";
import { createTokenChannel, takeFragmentToken, tokenTimeoutMs } from "./token";

afterEach(() => {
  vi.useRealTimers();
});

describe("the token in the URL fragment", () => {
  it("reads the token and removes the fragment from the address", () => {
    history.replaceState(null, "", "/app/widget?lang=en#token=jwt.abc.def");
    const length = history.length;
    expect(takeFragmentToken()).toBe("jwt.abc.def");
    expect(location.href).toBe("http://localhost:3000/app/widget?lang=en");
    // The page replaced the entry: the history has no entry with the token.
    expect(history.length).toBe(length);
  });

  it("finds no token without one, and keeps another fragment", () => {
    history.replaceState(null, "", "/app/widget#section");
    expect(takeFragmentToken()).toBeUndefined();
    expect(location.hash).toBe("#section");
    history.replaceState(null, "", "/app/widget#token=");
    expect(takeFragmentToken()).toBeUndefined();
    expect(location.hash).toBe("");
  });
});

describe("a token from the app through the bridge", () => {
  const channel = () => {
    const sent: BridgeMessage[] = [];
    const tokens = createTokenChannel((message) => sent.push(message));
    if (!tokens.request) throw new Error("A bridge gives a request.");
    return { sent, request: tokens.request, setToken: tokens.setToken };
  };

  it("asks the app once for the requests that run at the same time", async () => {
    const { sent, request, setToken } = channel();
    const first = request();
    const second = request();
    expect(sent).toEqual([{ type: "refref:token" }]);
    setToken("fresh.jwt");
    await expect(first).resolves.toBe("fresh.jwt");
    await expect(second).resolves.toBe("fresh.jwt");
    // A later request asks again.
    const third = request();
    expect(sent).toHaveLength(2);
    setToken("newer.jwt");
    await expect(third).resolves.toBe("newer.jwt");
  });

  it("fails after 10 seconds without a token, and a late token does nothing", async () => {
    vi.useFakeTimers();
    const { sent, request, setToken } = channel();
    const pending = request();
    const settled = expect(pending).rejects.toThrow("no Widget token");
    vi.advanceTimersByTime(tokenTimeoutMs - 1);
    expect(request()).toBe(pending);
    expect(sent).toHaveLength(1);
    vi.advanceTimersByTime(1);
    await settled;
    setToken("late.jwt");
    // The next request asks again and waits for its own answer.
    const next = request();
    expect(sent).toHaveLength(2);
    setToken("next.jwt");
    await expect(next).resolves.toBe("next.jwt");
  });

  it("fails at once when the app passes no token", async () => {
    const { request, setToken } = channel();
    const pending = request();
    setToken("");
    await expect(pending).rejects.toThrow("no Widget token");
    const again = request();
    setToken(null);
    await expect(again).rejects.toThrow("no Widget token");
  });

  it("has no request without a bridge, and setToken does nothing", () => {
    const tokens = createTokenChannel(undefined);
    expect(tokens.request).toBeUndefined();
    expect(() => tokens.setToken("jwt")).not.toThrow();
  });
});
