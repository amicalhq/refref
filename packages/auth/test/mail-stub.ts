import type { Email, EmailSender } from "../src/mail.js";

/** The emails of `testEmailSender`, in the order they were sent. */
export const sentEmails: Email[] = [];

/**
 * A sender that keeps each email in `sentEmails`. It refuses an email whose
 * HTML does not hold its link, as the HTML escapes it.
 */
export const testEmailSender: EmailSender = (kind, email) => {
  if (!email.html.includes(email.link.replaceAll("&", "&amp;")))
    return Promise.reject(new Error(`The ${kind} email has no link.`));
  sentEmails.push(email);
  return Promise.resolve();
};

/** The newest email to `to`. */
export function newestEmail(to: string) {
  const email = sentEmails.filter((sent) => sent.to === to).at(-1);
  if (!email) throw new Error(`No email to ${to}`);
  return email;
}

/**
 * Opens a verification link on core, as the verification page of the auth
 * app does: Better Auth marks the email verified and signs the user in.
 */
export async function openVerificationLink(
  auth: {
    handler: (request: Request) => Promise<Response>;
    $context: Promise<{ baseURL: string }>;
  },
  link: string,
) {
  const { baseURL } = await auth.$context;
  const token = new URL(link).searchParams.get("token") ?? "";
  return auth.handler(
    new Request(`${baseURL}/verify-email?token=${encodeURIComponent(token)}`),
  );
}
