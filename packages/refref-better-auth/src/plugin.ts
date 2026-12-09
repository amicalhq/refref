import { identifyParticipantSchema } from "@refref/api-contracts/v1";
import type {
  AuthContext,
  BetterAuthPlugin,
  GenericEndpointContext,
  User,
} from "better-auth";
import { createAuthEndpoint, createAuthMiddleware } from "better-auth/api";
import { getDomain } from "tldts";
import { z } from "zod";
import type { RefRefPluginOptions, SignupTrackingData } from "./types";
import {
  RefRefAPIClient,
  RefRefAPIError,
  type RefRefDelivery,
} from "./utils/api-client";

/** The first-party cookie in which the RefRef landing script keeps the
 * browser's handle. */
const handleCookie = "refref_handle";
const handleMaxAge = 90 * 24 * 60 * 60;
/** RefRef makes handle IDs of URL-safe characters only. Another cookie value
 * identifies nothing and is never sent. */
const handleSchema = identifyParticipantSchema.shape.handle.regex(/^[\w-]+$/);
const emailBodySchema = z.object({ email: z.string().min(1) });
const anonymousSchema = z.object({ isAnonymous: z.literal(true) });
const otpSendBodySchema = z.object({ type: z.literal("sign-in") });
/** The email-code plugin with `resendStrategy: "reuse"`: a new request gives
 * any browser the code of the first request and creates no verification row. */
const reusedCodesSchema = z.object({
  id: z.literal("email-otp"),
  options: z.object({ resendStrategy: z.literal("reuse") }),
});
const organizationSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  slug: z.string(),
  createdAt: z.coerce.date(),
  members: z.array(z.object({ userId: z.string().min(1) })),
});

const cookieHandle = (context: GenericEndpointContext) =>
  handleSchema.safeParse(context.getCookie(handleCookie)).data;
/** A user of the Better Auth anonymous plugin. Its creation is not an
 * account creation, so it identifies nothing and signs up
 * nothing; the account that it later links to is the creation. */
const isAnonymous = (user: object) => anonymousSchema.safeParse(user).success;
/** The handle of the browser of the person who signs up. A request of a
 * signed-in user, for example an admin who creates an account for another
 * person, identifies nothing; an anonymous session is still a visitor. */
const visitorHandle = (context: GenericEndpointContext) => {
  const session = context.context.session;
  return session && !isAnonymous(session.user)
    ? undefined
    : cookieHandle(context);
};
const signupUser = (user: User) => ({
  id: user.id,
  email: user.email,
  name: user.name,
});

/**
 * The sign-in challenge of a verification row: a magic-link token, or an
 * email code with the identifier of its email. `send` is the request that
 * starts the flow and `consume` the request that completes it. A wrong code
 * replaces the row with one that keeps the code, so its challenge stays. An
 * email code is a challenge only when each request makes its own code
 * (`codes`): a reused code binds no browser.
 */
const challengePaths = {
  send: {
    "/sign-in/magic-link": "magic-link",
    "/email-otp/send-verification-otp": "email-otp",
  },
  consume: {
    "/magic-link/verify": "magic-link",
    "/sign-in/email-otp": "email-otp",
  },
} as const;
function challengeOf(
  context: GenericEndpointContext,
  row: { identifier: string; value: string },
  phase: keyof typeof challengePaths,
  codes: boolean,
) {
  const paths: Partial<Record<string, "magic-link" | "email-otp">> =
    challengePaths[phase];
  const flow = paths[context.path];
  if (flow === "magic-link") return `magic-link\n${row.identifier}`;
  if (flow !== "email-otp" || !codes) return undefined;
  // Only a sign-in code can create an account.
  if (phase === "send" && !otpSendBodySchema.safeParse(context.body).success)
    return undefined;
  // The value is `<code>:<attempts>`.
  const colon = row.value.lastIndexOf(":");
  const code = colon < 0 ? row.value : row.value.slice(0, colon);
  return `email-otp\n${row.identifier}\n${code}`;
}
const encoder = new TextEncoder();
/** The reference key of a challenge: its HMAC with the Better Auth secret,
 * so the key shows no token, code, or email. */
async function referenceKey(secret: string, challenge: string) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign("HMAC", key, encoder.encode(challenge));
  return Array.from(new Uint8Array(mac), (byte) =>
    byte.toString(16).padStart(2, "0"),
  ).join("");
}
/** The requests in which the creator of an account verifies its email: the
 * consumption of the verification link or of the verification code. Another
 * proof, such as a magic link, an email sign-in code, or a password reset,
 * can come from the owner of an email that another person registered. */
const creatorVerifications = new Set([
  "/verify-email",
  "/email-otp/verify-email",
]);
/** The creator's browser waits this long for the creator's verification. */
const creatorReferenceDays = 30;
/**
 * The reference key of the browser that created an unverified account
 * (`email-verified` mode). The key covers the user, its email, and the
 * password hash of its credential account, so a password reset, or another
 * email, never resolves it. Better Auth commits the credential with the user,
 * before `user.create.after`.
 */
async function creatorReference(auth: AuthContext, user: User) {
  const credential = await auth.internalAdapter.findCredentialAccount(user.id);
  return referenceKey(
    auth.secret,
    `email-verification\n${user.id}\n${user.email}\n${credential?.password ?? ""}`,
  );
}

export const refrefAnalytics = (options: RefRefPluginOptions) => {
  if (
    !options.apiKey ||
    !options.apiUrl ||
    !options.projectId ||
    typeof options.resolveSignup !== "function"
  )
    throw new Error(
      "RefRef requires an API key, apiUrl, projectId, and a participant resolver.",
    );
  const client = new RefRefAPIClient(options.apiKey, options.apiUrl);
  const { projectId } = options;
  const person = options.milestone === "group-created" ? undefined : options;
  const group = options.milestone === "group-created" ? options : undefined;
  // The reference key of the challenge that a request consumed.
  const consumed = new WeakMap<GenericEndpointContext, string>();
  // The requests that verify the email of a user.
  const verifying = new WeakSet<GenericEndpointContext>();

  const report = async (
    auth: AuthContext,
    error: unknown,
    delivery?: RefRefDelivery,
  ) => {
    if (options.onError) await options.onError(error, delivery);
    else
      auth.logger.error(
        `RefRef ${delivery?.operation ?? "resolveSignup"} failed`,
        error,
      );
  };
  /** Sends one call, and gives its reported failure. A handle or reference
   * that RefRef does not take (unknown, identified to another participant,
   * or expired) identifies nothing and is not an error. */
  const send = async (
    auth: AuthContext,
    delivery: RefRefDelivery,
  ): Promise<{ error: unknown } | undefined> => {
    try {
      await client.deliver(delivery);
    } catch (error) {
      const refused =
        delivery.operation === "identify" &&
        error instanceof RefRefAPIError &&
        (error.status === 404 || error.status === 409);
      if (refused) return undefined;
      await report(auth, error, delivery);
      return { error };
    }
  };
  /** Runs the calls of one moment in order, in the background when Better
   * Auth has a background task handler. It never fails the request. */
  const run = (auth: AuthContext, task: () => Promise<void>) =>
    auth.runInBackgroundOrAwait(
      task().catch((error: unknown) => report(auth, error)),
    );
  const signup = (
    fact: SignupTrackingData,
    createdAt: Date,
    handle: string | undefined,
  ): RefRefDelivery => ({
    operation: "signup",
    body: {
      occurredAt: createdAt.toISOString(),
      ...fact,
      projectId,
      ...(handle && { identify: { handle } }),
    },
  });
  /** The signup of a person. The reference of its starting browser (`key`)
   * resolves first, so the signup sees that browser's handle. A signup never
   * waits for a later resolve, so when the resolve fails, the signup is not
   * sent: both calls go to `onError`, to send again in that order. */
  const signUpPerson = (
    auth: AuthContext,
    resolver: NonNullable<typeof person>,
    user: User,
    request: Request | undefined,
    handle: string | undefined,
    key?: () => Promise<string | undefined>,
  ) =>
    run(auth, async () => {
      const fact = await resolver.resolveSignup({
        user: signupUser(user),
        request,
      });
      const reference = await key?.();
      const failed =
        reference &&
        (await send(auth, {
          operation: "identify",
          body: {
            projectId,
            reference: { key: reference },
            participant: fact.participant,
          },
        }));
      const delivery = signup(fact, user.createdAt, handle);
      if (failed) await report(auth, failed.error, delivery);
      else await send(auth, delivery);
    });

  return {
    id: "refref-analytics",
    init(auth) {
      // The plugin sees a consumed challenge only through the delete hook of
      // a verification row in the database.
      const references =
        person !== undefined &&
        (!auth.options.secondaryStorage ||
          auth.options.verification?.storeInDatabase === true);
      const codes = !(auth.options.plugins ?? []).some(
        (plugin) => reusedCodesSchema.safeParse(plugin).success,
      );
      return {
        options: {
          databaseHooks: {
            user: {
              create: {
                // Account creation is the identity moment,
                // for every method: email, social, magic link, or code.
                async after(user, context) {
                  if (!person || isAnonymous(user)) return;
                  const handle = context ? visitorHandle(context) : undefined;
                  // An account whose email is not proven yet: its creating
                  // browser belongs to the person only when the creator
                  // verifies the email, not when the owner of an email that
                  // the creator registered takes the account over.
                  if (
                    person.milestone === "email-verified" &&
                    !user.emailVerified
                  ) {
                    if (!handle) return;
                    const expiresAt = new Date(
                      Date.now() + creatorReferenceDays * 86_400_000,
                    ).toISOString();
                    await run(auth, async () => {
                      const key = await creatorReference(auth, user);
                      await send(auth, {
                        operation: "identify",
                        body: {
                          projectId,
                          handle,
                          reference: { key, expiresAt },
                        },
                      });
                    });
                    return;
                  }
                  const key = context ? consumed.get(context) : undefined;
                  await signUpPerson(
                    auth,
                    person,
                    user,
                    context?.request,
                    handle,
                    () => Promise.resolve(key),
                  );
                },
              },
              update: {
                before(data, context) {
                  if (
                    person?.milestone === "email-verified" &&
                    context &&
                    data.emailVerified === true
                  )
                    verifying.add(context);
                  return Promise.resolve();
                },
                // The first verified state is the signup. Its time is the
                // account creation, so a later verification of the same user
                // repeats the same fact, which RefRef takes once.
                // Better Auth gives null when the update matched no row.
                async after(user: User | null, context) {
                  if (!person || !context || !verifying.delete(context)) return;
                  if (!user?.emailVerified || isAnonymous(user)) return;
                  // The creator's verification resolves the reference of the
                  // creating browser. Another proof, which Better Auth treats
                  // as a takeover of unproven access, identifies only the
                  // browser that gives it.
                  if (creatorVerifications.has(context.path))
                    await signUpPerson(
                      auth,
                      person,
                      user,
                      context.request,
                      undefined,
                      () => creatorReference(auth, user),
                    );
                  else
                    await signUpPerson(
                      auth,
                      person,
                      user,
                      context.request,
                      visitorHandle(context),
                    );
                },
              },
            },
            verification: {
              create: {
                // A magic link or code that can create an account identifies
                // the browser's handle to the reference of its challenge.
                async after(verification, context) {
                  if (!references || !context) return;
                  const challenge = challengeOf(
                    context,
                    verification,
                    "send",
                    codes,
                  );
                  const handle = visitorHandle(context);
                  const email = emailBodySchema.safeParse(context.body).data;
                  if (!challenge || !handle || !email) return;
                  // A link or code for an existing account is a sign-in.
                  if (
                    await context.context.internalAdapter.findUserByEmail(
                      email.email,
                    )
                  )
                    return;
                  const key = await referenceKey(auth.secret, challenge);
                  await run(auth, async () => {
                    await send(auth, {
                      operation: "identify",
                      body: { projectId, handle, reference: { key } },
                    });
                  });
                },
              },
              delete: {
                // The cleanup of a request also deletes expired rows; the
                // consumed challenge is its first live row.
                async after(verification, context) {
                  if (!references || !context || consumed.has(context)) return;
                  if (verification.expiresAt < new Date()) return;
                  const challenge = challengeOf(
                    context,
                    verification,
                    "consume",
                    codes,
                  );
                  if (challenge)
                    consumed.set(
                      context,
                      await referenceKey(auth.secret, challenge),
                    );
                },
              },
            },
          },
        },
      };
    },
    hooks: {
      after: [
        {
          // The creation of the organization is the signup of the group, and
          // identifies the creator's browser to it. Members never identify.
          matcher: (context) =>
            group !== undefined && context.path === "/organization/create",
          handler: createAuthMiddleware(async (context) => {
            const organization = organizationSchema.safeParse(
              context.context.returned,
            ).data;
            const creator = organization?.members[0];
            if (!group || !organization || !creator) return;
            const handle = cookieHandle(context);
            const auth = context.context;
            await run(auth, async () => {
              const fact = await group.resolveSignup({
                user: { id: creator.userId },
                organization: {
                  id: organization.id,
                  name: organization.name,
                  slug: organization.slug,
                },
                request: context.request,
              });
              await send(auth, signup(fact, organization.createdAt, handle));
            });
          }),
        },
      ],
    },
    endpoints: {
      /**
       * `POST /refref/handle`: sets the browser's `refref_handle` cookie again
       * from the server, which Safari keeps longer than a cookie of a script.
       * It never creates or changes the value.
       */
      refreshRefRefHandle: createAuthEndpoint(
        "/refref/handle",
        { method: "POST" },
        async (context) => {
          const handle = cookieHandle(context);
          if (handle)
            context.setCookie(handleCookie, handle, {
              path: "/",
              maxAge: handleMaxAge,
              sameSite: "lax",
              secure: context.context.baseURL.startsWith("https:"),
              httpOnly: false,
              // The registrable domain, as the landing script finds it.
              // Browsers also refuse the private suffixes (`vercel.app`).
              domain:
                options.cookieDomain ??
                getDomain(context.context.baseURL, {
                  allowPrivateDomains: true,
                }) ??
                undefined,
            });
          return context.json({ handle: handle ?? null });
        },
      ),
    },
  } satisfies BetterAuthPlugin;
};
