import * as React from "react";
import { InvitationEmail } from "./templates/InvitationEmail.js";
import { PasswordResetEmail } from "./templates/PasswordResetEmail.js";
import { EmailVerificationEmail } from "./templates/EmailVerificationEmail.js";
import { renderEmail } from "./utils/render.js";

/**
 * Generates HTML for an invitation email
 * @param params - Invitation parameters
 * @returns HTML string ready to be sent via email
 */
export async function renderInvitationEmail(params: {
  workspaceName: string;
  role: string;
  inviterName?: string;
  inviterEmail?: string;
  inviteLink: string;
}): Promise<string> {
  return await renderEmail(React.createElement(InvitationEmail, params));
}

/**
 * Generates HTML for a password reset email
 * @param resetLink - The auth app page that sets a new password
 * @returns HTML string ready to be sent via email
 */
export async function renderPasswordResetEmail(
  resetLink: string,
): Promise<string> {
  return await renderEmail(
    React.createElement(PasswordResetEmail, { resetLink }),
  );
}

/**
 * Generates HTML for an email verification email, for example after a change
 * of email address
 * @param verificationLink - The auth app page that confirms the address
 * @returns HTML string ready to be sent via email
 */
export async function renderEmailVerificationEmail(
  verificationLink: string,
): Promise<string> {
  return await renderEmail(
    React.createElement(EmailVerificationEmail, { verificationLink }),
  );
}
