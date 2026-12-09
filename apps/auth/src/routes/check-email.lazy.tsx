import { useState } from "react";
import { createLazyFileRoute, Link } from "@tanstack/react-router";
import { Button } from "@refref/ui/components/ui/button";
import {
  useCooldown,
  verificationMailCooldown,
} from "@refref/ui/hooks/use-cooldown";
import { PageCard } from "../components/auth-card";
import { authClient } from "../lib/auth-client";
import { authAppReturnPath } from "@refref/types";

/** The session storage key of the email in Better Auth UI. */
const verifyEmailKey = "better-auth-ui.verify-email";

export const Route = createLazyFileRoute("/check-email")({
  component: CheckEmail,
});

function CheckEmail() {
  const search = Route.useSearch();
  // Better Auth UI keeps the email of the sign-in or sign-up here.
  const email =
    search.email ?? sessionStorage.getItem(verifyEmailKey) ?? undefined;
  const { redirectTo } = search;
  // Core has just sent the mail.
  const { left: wait, start } = useCooldown(verificationMailCooldown, true);
  const [failed, setFailed] = useState(false);

  const sendAgain = async () => {
    if (!email) return;
    start();
    const { error } = await authClient.sendVerificationEmail({
      email,
      callbackURL: `${window.location.origin}${authAppReturnPath(redirectTo)}`,
    });
    setFailed(Boolean(error));
  };

  return (
    <PageCard
      title="Check your email"
      description={
        email
          ? `We sent a link to ${email}. Open it to confirm your email address and sign in.`
          : "We sent you a link. Open it to confirm your email address and sign in."
      }
    >
      {failed && (
        <p className="text-destructive text-center text-sm" role="alert">
          The link was not sent. Wait a minute and try again.
        </p>
      )}
      {email && (
        <Button
          variant="outline"
          disabled={wait > 0}
          onClick={() => void sendAgain()}
        >
          {wait > 0
            ? `Send the link again in ${wait} s`
            : "Send the link again"}
        </Button>
      )}
      <Link
        to="/sign-in"
        search={{ redirectTo }}
        className="text-center text-sm underline"
      >
        Back to sign-in
      </Link>
    </PageCard>
  );
}
