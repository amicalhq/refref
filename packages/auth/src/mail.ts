/**
 * An email that RefRef sends: one recipient, a subject, the rendered HTML,
 * and the action link that the HTML contains, such as the link of an email
 * verification, a password reset, or an invitation.
 */
export type Email = {
  to: string;
  subject: string;
  html: string;
  link: string;
};

/**
 * Sends the email of `kind`, a short name for the logs, such as
 * "password reset". It throws when the email was not sent. Better Auth
 * catches the error and still answers with success, so a sender logs its
 * own failures.
 *
 * `authConfigFromEnv` uses `logEmailSender` unless it gets a `sendEmail`.
 * To send real email, write a sender for your mail provider and give it to
 * core's `buildApp` as `sendEmail`.
 */
export type EmailSender = (kind: string, email: Email) => Promise<void>;

type EmailLogger = {
  info: (message: string, meta?: Record<string, unknown>) => void;
};

/**
 * The default sender: it sends nothing and writes the recipient, the
 * subject, and the action link to the server log, so that a developer can
 * open the link. The link signs in or acts for the recipient, so use another
 * sender where other people can read the log.
 */
export function logEmailSender(logger: EmailLogger): EmailSender {
  return (kind, { to, subject, link }) => {
    logger.info(`Email not sent (${kind}): open its link from this log`, {
      to,
      subject,
      link,
    });
    return Promise.resolve();
  };
}

/**
 * A name that a user chose, such as a Workspace name, for a mail subject or
 * text: no control characters (a line break could start a header), single
 * spaces, and at most 60 characters, so that a long name cannot fill the
 * subject with text of its own.
 */
export function mailName(name: string): string {
  const clean = name
    .replace(/\p{Cc}/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
  return clean.length > 60 ? `${clean.slice(0, 59)}…` : clean;
}
