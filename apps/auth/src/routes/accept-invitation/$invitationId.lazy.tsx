import { useState } from "react";
import { createLazyFileRoute, useRouter } from "@tanstack/react-router";
import { Button } from "@refref/ui/components/ui/button";
import { FieldError } from "@refref/ui/components/ui/field";
import { Spinner } from "@refref/ui/components/ui/spinner";
import { PageCard } from "../../components/auth-card";
import { InvitationSignIn } from "../../components/invitation-sign-in";
import { authClient } from "../../lib/auth-client";
import { pageErrorMessage } from "../../lib/localization";

export const Route = createLazyFileRoute("/accept-invitation/$invitationId")({
  component: InvitationPage,
});

function InvitationPage() {
  const router = useRouter();
  const state = Route.useLoaderData();
  const { email, error } = Route.useSearch();
  const { config } = Route.useRouteContext();

  // The loader reads the invitation again with the new session.
  if (!state.signedIn)
    return (
      <InvitationSignIn
        invitedEmail={email}
        signInError={error}
        signInMethods={config.signInMethods}
        onSignedIn={() => router.invalidate()}
      />
    );

  if (!state.invitation) {
    const useAnotherAccount = (
      <Button
        key="sign-out"
        variant={state.notRecipient ? "default" : "outline"}
        onClick={() =>
          void authClient.signOut().then(() => router.invalidate())
        }
      >
        Use another account
      </Button>
    );
    const openRefRef = (
      <Button
        key="open"
        variant={state.notRecipient ? "outline" : "default"}
        nativeButton={false}
        render={<a href={config.appURL} />}
      >
        Open RefRef
      </Button>
    );
    return (
      <PageCard
        title="Invitation not available"
        description={`${
          state.notRecipient
            ? "This invitation is for another email address."
            : "This invitation was already accepted, has expired, or was cancelled. Ask the person who invited you for a new one."
        } You are signed in as ${state.email}.`}
      >
        {/* For another email, signing in again is the way forward. */}
        {state.notRecipient
          ? [useAnotherAccount, openRefRef]
          : [openRefRef, useAnotherAccount]}
      </PageCard>
    );
  }

  return (
    <InvitationAcceptance
      invitation={state.invitation}
      appURL={config.appURL}
    />
  );
}

/**
 * Accepts the invitation. Better Auth makes the inviting Workspace the
 * active Workspace, and the webapp root opens.
 */
function InvitationAcceptance({
  invitation,
  appURL,
}: {
  invitation: {
    id: string;
    role: string;
    organizationName: string;
    inviterEmail: string;
  };
  appURL: string;
}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  async function accept() {
    setPending(true);
    setError(undefined);
    const { error } = await authClient.organization.acceptInvitation({
      invitationId: invitation.id,
    });
    if (error) {
      setError(pageErrorMessage(error));
      setPending(false);
      return;
    }
    window.location.assign(appURL);
  }

  return (
    <PageCard
      title="Accept the invitation"
      description={
        <>
          {invitation.inviterEmail} invites you to join{" "}
          <strong>{invitation.organizationName}</strong> as {invitation.role}.
        </>
      }
    >
      <FieldError>{error}</FieldError>
      <Button disabled={pending} onClick={() => void accept()}>
        {pending && <Spinner />}
        Accept
      </Button>
    </PageCard>
  );
}
