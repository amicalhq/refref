import { widgetStore } from "./store";

/** A request that the API refused for good (401): the session of the token ended. */
export class SessionEnded extends Error {}

/**
 * Sends a Widget API request with `token`, the Widget JWT of the `init` of
 * `session`. When the API refuses an expired token (401), it gets a new one
 * from the `getToken` function of the `init`, keeps it, and sends the
 * request once more. Without `getToken`, when it fails, or after a later
 * `init`, it returns the refusal.
 */
export async function sendWithToken(
  session: number,
  token: string,
  request: (token: string) => Promise<Response>,
) {
  const response = await request(token);
  const current = () => widgetStore.getState().session === session;
  const { getToken } = widgetStore.getState();
  if (response.status !== 401 || !getToken || !current()) return response;
  let fresh: string;
  try {
    fresh = await getToken();
  } catch (error) {
    console.error("RefRef getToken failed:", error);
    return response;
  }
  if (!current()) return response;
  widgetStore.setState({ token: fresh });
  return request(fresh);
}
