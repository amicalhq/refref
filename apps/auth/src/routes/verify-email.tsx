import { createFileRoute } from "@tanstack/react-router";

/**
 * The link of the email verification mail opens this page: after a sign-up
 or a change of email address in the webapp. The page sends the
 * token to core, which signs the user in, and then opens `callbackURL`.
 */
export const Route = createFileRoute("/verify-email")({
  validateSearch: (search): { token?: string; callbackURL?: string } => ({
    token: typeof search.token === "string" ? search.token : undefined,
    callbackURL:
      typeof search.callbackURL === "string" ? search.callbackURL : undefined,
  }),
});
