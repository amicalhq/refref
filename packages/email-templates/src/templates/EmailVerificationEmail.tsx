import * as React from "react";
import { LinkEmail } from "../components/LinkEmail.js";

interface EmailVerificationEmailProps {
  verificationLink?: string;
}

export function EmailVerificationEmail({
  verificationLink = "https://auth.example.com/verify-email?token=example",
}: EmailVerificationEmailProps) {
  return (
    <LinkEmail
      preview="Confirm your email address for RefRef"
      heading="Confirm your email address"
      text="Click the button below to confirm this email address for your RefRef account. The link signs you in."
      buttonLabel="Confirm email address"
      link={verificationLink}
      notice="This link expires in 1 hour. If you did not create a RefRef account or change its email address, you can safely ignore this email."
    />
  );
}

export default EmailVerificationEmail;
