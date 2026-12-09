import { schema } from "@refref/coredb";
import { eq } from "drizzle-orm";
import type { FastifyInstance, InjectOptions } from "fastify";

/**
 * Signs a user up through Better Auth and signs it in. A password account
 * signs in only with a verified email, so the helper marks the email
 * verified, as the link of the verification mail does, and then signs in.
 * It answers the sign-up when the sign-up fails, else the sign-in, which
 * has the user and the session cookie.
 */
export async function signUpVerified(
  app: FastifyInstance,
  options: Omit<InjectOptions, "payload"> & {
    payload: { email: string; password: string; name: string };
  },
) {
  const signUp = await app.inject({
    ...options,
    method: "POST",
    url: "/api/auth/sign-up/email",
  });
  if (signUp.statusCode !== 200) return signUp;
  const { email, password } = options.payload;
  await app.db
    .update(schema.user)
    .set({ emailVerified: true })
    .where(eq(schema.user.email, email.toLowerCase()));
  return app.inject({
    ...options,
    method: "POST",
    url: "/api/auth/sign-in/email",
    payload: { email, password },
  });
}
