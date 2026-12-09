import { initRefRef } from "@/lib/refref";
import { SessionEnded } from "@/lib/request";
import { widgetStore } from "@/lib/store";

/**
 * The result of a start: `ready`, `ended` (no bridge to get a token from, or
 * the API refused the token, also a new one from the app), or `error`
 * (another failure, which a retry can fix, also an app that did not answer a
 * token request in time).
 */
export type StartResult = "ready" | "ended" | "error";

/**
 * Starts the Widget of the app page, inline in `mount`. It uses the newest
 * token of the store (the token of the fragment, or a later one), else one
 * from the app. After a 401 the Widget asks the app for a new token
 * (`getToken`) and sends the request once more.
 */
export async function startWidget(
  getToken: (() => Promise<string>) | undefined,
  mount: HTMLElement,
): Promise<StartResult> {
  let token = widgetStore.getState().token;
  if (!token) {
    if (!getToken) return "ended";
    try {
      token = await getToken();
    } catch {
      return "error";
    }
  }
  // A token request that fails after a 401 leaves the refusal of the old
  // token, which init reports as an ended session; a retry can still get a
  // new token.
  const refresh = { failed: false };
  const getFresh =
    getToken &&
    (() =>
      getToken().catch((error: unknown) => {
        refresh.failed = true;
        throw error;
      }));
  try {
    await initRefRef().init({ token, getToken: getFresh, mount });
    return "ready";
  } catch (error) {
    return error instanceof SessionEnded && !refresh.failed ? "ended" : "error";
  }
}
