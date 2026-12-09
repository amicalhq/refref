/*
 * The callback page of the auth app, shared by the auth app, which builds
 * the callback URL of each sign-in method, and core.
 */

// base64url without padding. A verify route can decode its callback URL one
// more time than a URL parser does, which breaks a percent-encoded `redirectTo` at its first "&" or "#". A base64url
// value has no character that a decode changes.
function toBase64Url(value: string): string {
  const bytes = new TextEncoder().encode(value);
  const binary = Array.from(bytes, (byte) => String.fromCharCode(byte)).join(
    "",
  );
  return btoa(binary)
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

/**
 * The page of the auth app that each sign-in method returns to. It checks
 * `redirectTo` and opens the result, so the cross-origin navigation happens
 * there. The value is base64url-encoded; `callbackRedirectTo` reads it.
 */
export const callbackPath = (redirectTo: string | undefined) =>
  redirectTo === undefined
    ? "/callback"
    : `/callback?redirectTo=${toBase64Url(redirectTo)}`;

/**
 * The auth app path that a sign-in opens when it completes: a path of the
 * auth app as it is; any other destination through
 * `callbackPath`, which checks it, and without one the callback page alone.
 * A protocol-relative URL is not a path.
 */
export const authAppReturnPath = (redirectTo: string | undefined) =>
  redirectTo !== undefined && /^\/(?![/\\])/.test(redirectTo)
    ? redirectTo
    : callbackPath(redirectTo);

/** The `redirectTo` of a `callbackPath` URL, or `undefined`. */
export function callbackRedirectTo(
  value: string | undefined,
): string | undefined {
  if (value === undefined || !/^[\w-]*$/.test(value)) return;
  try {
    const binary = atob(value.replaceAll("-", "+").replaceAll("_", "/"));
    return new TextDecoder("utf-8", { fatal: true }).decode(
      Uint8Array.from(binary, (char) => char.charCodeAt(0)),
    );
  } catch {
    return;
  }
}
