import { createFileRoute, redirect } from "@tanstack/react-router";
import { callbackRedirectTo } from "@refref/types";
import { safeRedirectTo } from "../lib/redirect-to";

/**
 * Each sign-in method returns here: better-auth-ui navigates here after a
 * password sign-in, and core redirects here after a social sign-in. The page opens the checked `redirectTo`, else the webapp root.
 * With an `error` from core, it shows the error. Core also sends the errors
 * of a social sign-in here (`onAPIError.errorURL` in `@refref/auth`).
 */
export const Route = createFileRoute("/callback")({
  // `redirectTo` stays base64url-encoded here (`callbackPath`): the router
  // can write the validated search back to the URL and validate it again.
  validateSearch: (search): { redirectTo?: string; error?: string } => ({
    redirectTo:
      typeof search.redirectTo === "string" ? search.redirectTo : undefined,
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  beforeLoad: ({ search, context }) => {
    if (search.error === undefined)
      redirect({
        href: safeRedirectTo(
          callbackRedirectTo(search.redirectTo),
          context.config,
          window.location.origin,
        ),
        replace: true,
        throw: true,
      });
  },
});
