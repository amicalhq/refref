import { authAppReturnPath, type AuthAppConfig } from "@refref/types";

const ORIGIN = "https://redirect.invalid";

/**
 * The path checks of a return path: one leading "/", and no "//",
 * backslash, control character, or encoded path separator. An auth route
 * (`/auth/*` or `/api/auth/*`) is not accepted. Returns the normalized path,
 * query, and fragment, or `undefined`.
 */
function checkedPath(value: string): string | undefined {
  if (!value.startsWith("/") || /\/\/|\\|\p{Cc}/u.test(value)) return;
  const url = new URL(value, ORIGIN);
  if (
    url.origin !== ORIGIN ||
    /%2f|%5c/i.test(url.pathname) ||
    /^\/(api\/)?auth(\/|$)/.test(url.pathname)
  )
    return;
  return url.pathname + url.search + url.hash;
}

/**
 * The page that the auth app opens after sign-in. It accepts only an
 * absolute `http` or `https` URL without user information on an origin of
 * `trustedOrigins`, the build-time copy of the core origin list. The auth
 * app origin is not accepted: each of its pages is an
 * auth page, for example sign-out. The path must pass the checks of the
 * Console return path. Any other value, a relative path included, gives the
 * webapp root (`appURL`).
 */
export function safeRedirectTo(
  value: string | undefined,
  { appURL, trustedOrigins }: Pick<AuthAppConfig, "appURL" | "trustedOrigins">,
  authAppOrigin: string,
): string {
  // The URL parser removes tabs and line breaks and reads a backslash as a
  // slash, so these checks use the value as it came.
  if (!value || /\\|\p{Cc}/u.test(value) || !URL.canParse(value)) return appURL;
  const url = new URL(value);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username !== "" ||
    url.password !== "" ||
    url.origin === authAppOrigin ||
    !trustedOrigins.includes(url.origin)
  )
    return appURL;
  const path = checkedPath(url.pathname + url.search + url.hash);
  return path === undefined ? appURL : url.origin + path;
}

/**
 * The page to open after a verification link: the `callbackURL` of the mail
 * when it is a page of the auth app that a sign-in returns to (the callback
 * page or an invitation page, `/accept-invitation/<id>`; each checks its
 * input), else `undefined`. A sign-in page sends a relative callback URL,
 * for example `/callback?redirectTo=…`; it names a page of the auth app.
 */
export function verifiedCallback(
  callbackURL: string | undefined,
  authAppOrigin: string,
): string | undefined {
  if (!callbackURL) return;
  const relative = checkedPath(callbackURL);
  if (relative === undefined && !URL.canParse(callbackURL)) return;
  const url = new URL(relative ?? callbackURL, authAppOrigin);
  if (
    url.origin !== authAppOrigin ||
    !(
      url.pathname === "/callback" ||
      /^\/accept-invitation\/[\w-]+$/.test(url.pathname)
    )
  )
    return;
  return url.href;
}

/**
 * The auth app path that a Better Auth UI link or navigation opens, with the
 * return of the current page:
 *
 * - A destination outside the auth app goes through the callback page
 *   (`authAppReturnPath`), which checks it.
 * - A page without a query of its own keeps the query of the current
 *   page: `redirectTo` and `email`.
 * - A page with a query keeps the `redirectTo` of the current page, unless
 *   it has its own.
 */
export function authAppHref(
  to: string,
  current: { pathname: string; search: string },
): string {
  const path = authAppReturnPath(to);
  const url = new URL(path, ORIGIN);
  if (url.search === "") return url.pathname + current.search + url.hash;
  const redirectTo = new URLSearchParams(current.search).get("redirectTo");
  if (redirectTo === null || url.searchParams.has("redirectTo")) return path;
  url.searchParams.set("redirectTo", redirectTo);
  return url.pathname + url.search + url.hash;
}
