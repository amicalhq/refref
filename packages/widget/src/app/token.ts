import type { Bridge } from "./bridge";

/** A token request through the bridge waits this long for the app. */
export const tokenTimeoutMs = 10_000;

/**
 * Reads the Widget JWT from the URL fragment (`#token=`) and removes the
 * fragment, so the address and the history keep no token.
 */
export function takeFragmentToken(): string | undefined {
  const token = new URLSearchParams(location.hash.slice(1)).get("token");
  if (token === null) return undefined;
  history.replaceState(history.state, "", location.pathname + location.search);
  return token || undefined;
}

/**
 * The tokens that the app passes into the page. `request` sends
 * `refref:token` and waits for `setToken`, the page global
 * `RefRefApp.setToken`; it is undefined without a bridge. Only one request
 * runs at a time: a call during a request gets its answer. A request fails
 * after 10 seconds, or when the app passes no token.
 */
export function createTokenChannel(bridge: Bridge | undefined) {
  let pending: Promise<string> | undefined;
  let answer: ((token: unknown) => void) | undefined;
  /** Answers the pending request; without one it does nothing. */
  const setToken = (token: unknown) => answer?.(token);
  if (!bridge) return { request: undefined, setToken };

  const request = () => {
    if (pending) return pending;
    pending = new Promise<string>((resolve, reject) => {
      const settle = (token: unknown) => {
        clearTimeout(timer);
        answer = undefined;
        if (typeof token === "string" && token) resolve(token);
        else reject(new Error("The app passed no Widget token."));
      };
      const timer = setTimeout(() => settle(undefined), tokenTimeoutMs);
      answer = settle;
    }).finally(() => {
      pending = undefined;
    });
    bridge({ type: "refref:token" });
    return pending;
  };
  return { request, setToken };
}
