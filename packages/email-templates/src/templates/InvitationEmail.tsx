import * as React from "react";
import { LinkEmail } from "../components/LinkEmail.js";

interface InvitationEmailProps {
  workspaceName?: string;
  role?: string;
  inviterName?: string;
  inviterEmail?: string;
  inviteLink?: string;
}

/**
 * The invitation of a Console user to a Workspace. Better Auth keeps an
 * invitation for 48 hours (`invitationExpiresIn`).
 */
export function InvitationEmail({
  workspaceName = "Acme",
  role = "member",
  inviterName,
  inviterEmail,
  inviteLink = "https://auth.example.com/accept-invitation/example",
}: InvitationEmailProps) {
  const inviter = inviterName || inviterEmail || "A teammate";
  const heading = `Join ${workspaceName} on RefRef`;
  return (
    <LinkEmail
      preview={`${inviter} invited you to ${workspaceName} on RefRef`}
      heading={heading}
      text={`${inviter} invited you to join the ${workspaceName} Workspace on RefRef as ${/^[aeiou]/i.test(role) ? "an" : "a"} ${role}. Sign in or create an account with this email address to accept.`}
      buttonLabel="Accept invitation"
      link={inviteLink}
      notice="This invitation expires in 48 hours. If you did not expect it, you can safely ignore this email."
    />
  );
}

export default InvitationEmail;
