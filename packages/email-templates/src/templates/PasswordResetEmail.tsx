import * as React from "react";
import { LinkEmail } from "../components/LinkEmail.js";

interface PasswordResetEmailProps {
  resetLink?: string;
}

export function PasswordResetEmail({
  resetLink = "https://auth.example.com/reset-password?token=example",
}: PasswordResetEmailProps) {
  return (
    <LinkEmail
      preview="Reset your RefRef password"
      heading="Reset your password"
      text="Click the button below to choose a new password for your RefRef account."
      buttonLabel="Reset password"
      link={resetLink}
      notice="This link expires in 1 hour. If you did not request a password reset, you can safely ignore this email."
    />
  );
}

export default PasswordResetEmail;
