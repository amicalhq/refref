import { createFileRoute } from "@tanstack/react-router";

/**
 * After a password sign-up, or a sign-in with an email that is not verified,
 * Better Auth UI opens this page. Core has sent the verification mail.
 * `redirectTo` is the page to open after the verification; `email` is the
 * address, else the one that Better Auth UI keeps in session storage.
 */
export const Route = createFileRoute("/check-email")({
  validateSearch: (search): { email?: string; redirectTo?: string } => ({
    email: typeof search.email === "string" ? search.email : undefined,
    redirectTo:
      typeof search.redirectTo === "string" ? search.redirectTo : undefined,
  }),
});
