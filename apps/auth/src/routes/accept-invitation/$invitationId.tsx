import { createFileRoute } from "@tanstack/react-router";
import { authClient } from "../../lib/auth-client";

/**
 * The link of the invitation mail:
 * `/accept-invitation/<invitation ID>?email=<invited email>`. A signed-out
 * user signs in or signs up with the invited email, because Better Auth
 * accepts an invitation only for its email. A signed-in user sees the
 * invitation; reading it needs a session.
 */
export const Route = createFileRoute("/accept-invitation/$invitationId")({
  validateSearch: (search): { email?: string; error?: string } => ({
    email: typeof search.email === "string" ? search.email : undefined,
    // A failed social sign-in returns with an error.
    error: typeof search.error === "string" ? search.error : undefined,
  }),
  loader: async ({ params }) => {
    const { data: session } = await authClient.getSession();
    if (!session) return { signedIn: false } as const;
    const { data: invitation, error } =
      await authClient.organization.getInvitation({
        query: { id: params.invitationId },
      });
    return {
      signedIn: true,
      email: session.user.email,
      invitation,
      notRecipient:
        error?.code === "YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION",
    } as const;
  },
});
