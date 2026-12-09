import { z } from "zod";

/**
 * An email that the pages fill in: the Zod email check, and at most 254
 * characters, the longest address that mail can carry (RFC 5321).
 */
const prefillSchema = z.email().max(254);

/**
 * The email that sign-in and sign-up fill in from the `email` of the page,
 * or `undefined` when the value does not look like an email.
 * The forms start with it as the value of their email field, so the person
 * can change it.
 */
export function prefilledEmail(value: string | undefined): string | undefined {
  const email = prefillSchema.safeParse(value);
  return email.success ? email.data : undefined;
}
