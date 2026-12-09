import {
  betterAuth,
  type Auth as BetterAuthInstance,
  type BetterAuthOptions,
  type DBFieldAttribute,
} from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { apiKey } from "@better-auth/api-key";
import { createAccessControl } from "better-auth/plugins/access";
import {
  adminAc,
  defaultRoles,
  defaultStatements,
} from "better-auth/plugins/organization/access";
import {
  organization,
  type DefaultOrganizationPlugin,
  type OrganizationOptions,
} from "better-auth/plugins";
import {
  isValidWorkspaceSlug,
  readableWorkspaceSlug,
} from "./workspace-slug.js";

/** How many random slugs a personal Workspace tries before sign-up fails. */
const slugAttempts = 5;

/**
 * Whether creating a Workspace failed because its slug is taken: Better
 * Auth's own check, or the unique index under a race.
 */
const isSlugTaken = (error: unknown) => {
  const text = JSON.stringify(error, Object.getOwnPropertyNames(error ?? {}));
  return /ORGANIZATION_ALREADY_EXISTS|already exists|23505/i.test(text);
};
import {
  renderEmailVerificationEmail,
  renderInvitationEmail,
  renderPasswordResetEmail,
} from "@refref/email-templates";
import { schema as coredbSchema, type DBType } from "@refref/coredb";
import { createId, type EntityType } from "@refref/id";
import {
  defaultWorkspaceName,
  originSchema,
  projectEnvironments,
  type ProjectEnvironment,
} from "@refref/types";
import { and, asc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { logEmailSender, mailName, type EmailSender } from "./mail.js";
export { logEmailSender, type Email, type EmailSender } from "./mail.js";

// Better Auth passes its default model name. RefRef stores `organization` as
// `workspace` and `member` as `workspaceMember`.
const betterAuthEntityTypes: Record<string, EntityType> = {
  user: "user",
  session: "session",
  account: "account",
  verification: "verification",
  rateLimit: "rateLimit",
  organization: "workspace",
  member: "workspaceMember",
  invitation: "invitation",
  apikey: "apikey",
};

// Better Auth rows get prefixed `@refref/id` IDs, as other RefRef rows do. A
// model without an entity type fails instead of storing an unprefixed ID.
function generateBetterAuthId({ model }: { model: string }): string {
  const entityType = betterAuthEntityTypes[model];
  if (!entityType) {
    throw new Error(`No @refref/id entity type for Better Auth model ${model}`);
  }
  return createId(entityType);
}

// Admins manage Workspace-owned API keys. Owners already have every API
// key action as Better Auth's creator role.
const apiKeyActions = ["create", "read", "update", "delete"] as const;
const ac = createAccessControl({
  ...defaultStatements,
  apiKey: apiKeyActions,
});
const roles = {
  ...defaultRoles,
  admin: ac.newRole({ ...adminAc.statements, apiKey: [...apiKeyActions] }),
};

/**
 * A key reaches the Projects of one environment. The key's environment is
 * the key configuration that created it (`apikey.config_id`), which Better
 * Auth never changes. Each create names `configId`; the create hook below
 * refuses any other value. The `default` configuration only lets
 * `verifyApiKey` find a key without a `configId`; `apikey_config_id_check`
 * keeps it from owning a key.
 */
const apiKeyConfiguration = {
  references: "organization",
  // No per-key rate limit: the Better Auth default of 10 requests a day
  // would reject a busy key as invalid.
  rateLimit: { enabled: false },
} as const;
const apiKeyConfigurations = [
  { ...apiKeyConfiguration, configId: "default" },
  ...projectEnvironments.map((environment) => ({
    ...apiKeyConfiguration,
    configId: environment,
    defaultPrefix: `refref_${environment}_`,
  })),
];

/**
 * The Workspace that the user made active last. At a new sign-in, the
 * webapp opens it. The session user carries it. Only the session update
 * hook of `getAuth` writes it: a client cannot set it at sign-up or with
 * `update-user`.
 */
const userAdditionalFields = {
  lastActiveOrganizationId: { type: "string", required: false, input: false },
} as const satisfies Record<string, DBFieldAttribute>;

/** The environment of a key's `configId`, or undefined for any other value. */
export function apiKeyEnvironment(
  configId: unknown,
): ProjectEnvironment | undefined {
  return projectEnvironments.find((environment) => environment === configId);
}

export interface AuthConfig {
  /**
   * The Better Auth base URL: core, for example https://core.example.com
   */
  baseURL: string;

  /**
   * Base URL of the pages that email links open: the auth app, for example
   * https://auth.example.com. The invitation, password reset, and email
   * verification links use it, and a failed social sign-in returns to its
   * callback page.
   */
  linkBaseURL: string;

  /**
   * `SameSite` of every Better Auth cookie. Apps on different sites need
   * `"none"`, which also sets `Secure`, because a browser refuses
   * `SameSite=None` without it. Default: `"lax"`, the Better Auth
   * attributes (`SameSite=Lax`, and `Secure` for an HTTPS `baseURL`).
   */
  cookieSameSite?: "lax" | "none";

  /**
   * Sends the verification, password reset, and invitation emails.
   * `authConfigFromEnv` gives `logEmailSender`, which only writes each
   * email to the log. Replace it with a sender for your mail provider.
   */
  sendEmail: EmailSender;

  /**
   * Database instance
   */
  db: DBType;

  /**
   * Database schema
   */
  schema: typeof coredbSchema;

  /**
   * Enabled social auth providers
   */
  enabledSocialAuth: string[];

  /**
   * Enable password authentication
   */
  enablePasswordAuth: boolean;

  /**
   * Google OAuth credentials (optional)
   */
  google?: {
    clientId: string;
    clientSecret: string;
  };

  /**
   * Logger instance
   */
  logger?: {
    info: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
  };

  /**
   * The app origins. Better Auth accepts requests and callback URLs from
   * them and from the `baseURL` origin.
   */
  trustedOrigins: string[];

  /**
   * `true`: Better Auth checks the `Origin` (CSRF) and the callback URLs also
   * in a test process (`NODE_ENV=test` or a set `TEST`), where it otherwise
   * skips these checks. Default: `false`, the Better Auth behavior.
   */
  alwaysCheckOrigin?: boolean;
}

/** An environment flag: `true` or `false`. */
export const flag = (fallback: "true" | "false") =>
  z
    .enum(["true", "false"])
    .default(fallback)
    .transform((value) => value === "true");

/** A comma-separated list. Blank entries are ignored. */
const list = <T extends z.ZodType<string, string>>(item: T) =>
  z
    .string()
    .transform((value) =>
      value
        .split(",")
        .map((entry) => entry.trim())
        .filter(Boolean),
    )
    .pipe(z.array(item));

/**
 * An HTTPS origin. Better Auth sets `Secure` cookies only for an HTTPS base
 * URL, and a production app origin gets credentialed CORS.
 */
const httpsOrigin = originSchema.refine(
  (value) => !URL.canParse(value) || new URL(value).protocol === "https:",
  "Expected an https:// origin in production",
);

/**
 * The variable of an app origin: an HTTPS origin in production, else an
 * origin with a local default. A production start must not fall back to a
 * local URL. Core also uses it for its other origins.
 */
export const publicOriginSchema = (
  production: boolean,
  localDefault: string,
) => (production ? httpsOrigin : originSchema.default(localDefault));

/**
 * The one copy of the rules of the auth variables, with `APP_URL`, the
 * default of `TRUSTED_ORIGINS`. Core and `apps/api` join this schema to
 * their own variables with `.and()`.
 */
export function authEnvSchema(production: boolean) {
  const appOrigin = production ? httpsOrigin : originSchema;
  const publicOrigin = (localDefault: string) =>
    publicOriginSchema(production, localDefault);
  return z
    .object({
      // The Better Auth base URL: core.
      CORE_URL: publicOrigin("http://localhost:3004"),
      // The webapp. Email links do not use it.
      APP_URL: publicOrigin("http://localhost:3000"),
      // The auth app. The email links open it.
      AUTH_APP_URL: publicOrigin("http://localhost:3006"),
      // The origins of the first-party browser apps. The CORS allowlist of
      // core, the Better Auth trusted origins, and the Origin check of the
      // Console scope of core /apps/v1 use this one list.
      // Default: APP_URL and AUTH_APP_URL.
      TRUSTED_ORIGINS: list(appOrigin).optional(),
      // `none` when the apps are on different sites; `lax` when they share
      // one site, as the localhost defaults do.
      AUTH_COOKIE_SAME_SITE: z.enum(["lax", "none"]).default("lax"),
      // Better Auth reads this from process.env. In production, Better Auth
      // refuses its default secret.
      BETTER_AUTH_SECRET: production ? z.string() : z.string().optional(),
      ENABLE_PASSWORD_AUTH: flag("true"),
      ENABLED_SOCIAL_AUTH: list(z.enum(["google"])).default([]),
      GOOGLE_CLIENT_ID: z.string().optional(),
      GOOGLE_CLIENT_SECRET: z.string().optional(),
    })
    .superRefine((env, context) => {
      if (!env.ENABLED_SOCIAL_AUTH.includes("google")) return;
      for (const name of ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET"] as const)
        if (env[name] === undefined)
          context.addIssue({
            code: "custom",
            path: [name],
            message: "Required when ENABLED_SOCIAL_AUTH lists google",
          });
    })
    .transform(({ TRUSTED_ORIGINS, ...env }) => ({
      ...env,
      TRUSTED_ORIGINS: TRUSTED_ORIGINS ?? [env.APP_URL, env.AUTH_APP_URL],
    }));
}

/**
 * The auth variables, as `authEnvSchema` parses them. `authConfigFromEnv`
 * makes the one configuration from them. `BETTER_AUTH_SECRET` is not here:
 * Better Auth reads it from `process.env`.
 */
export interface AuthEnv {
  /** The Better Auth `baseURL`: core. */
  CORE_URL: string;
  /** The auth app, the base of email links. */
  AUTH_APP_URL: string;
  /** The webapp, a default trusted origin. */
  APP_URL: string;
  TRUSTED_ORIGINS: string[];
  AUTH_COOKIE_SAME_SITE: "lax" | "none";
  ENABLE_PASSWORD_AUTH: boolean;
  ENABLED_SOCIAL_AUTH: string[];
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
}

/**
 * The one Better Auth configuration. Core mounts its handler. `apps/api`
 * builds the same instance and only verifies API keys.
 */
export function authConfigFromEnv(
  env: AuthEnv,
  runtime: Pick<AuthConfig, "db" | "schema"> & {
    // Required: the default email sender writes each email to it.
    logger: NonNullable<AuthConfig["logger"]>;
    /** A sender for your mail provider. Default: `logEmailSender`. */
    sendEmail?: EmailSender;
  },
): AuthConfig {
  return {
    ...runtime,
    baseURL: env.CORE_URL,
    linkBaseURL: env.AUTH_APP_URL,
    trustedOrigins: env.TRUSTED_ORIGINS,
    // The Origin and callback URL checks never depend on NODE_ENV or TEST.
    alwaysCheckOrigin: true,
    cookieSameSite: env.AUTH_COOKIE_SAME_SITE,
    sendEmail: runtime.sendEmail ?? logEmailSender(runtime.logger),
    enabledSocialAuth: env.ENABLED_SOCIAL_AUTH,
    enablePasswordAuth: env.ENABLE_PASSWORD_AUTH,
    google:
      env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET
        ? {
            clientId: env.GOOGLE_CLIENT_ID,
            clientSecret: env.GOOGLE_CLIENT_SECRET,
          }
        : undefined,
  };
}

type RefRefOrganizationOptions = Omit<
  OrganizationOptions,
  "schema" | "ac" | "roles"
> & {
  ac: typeof ac;
  roles: typeof roles;
  schema: {
    organization: { modelName: "workspace" };
    session: {
      modelName: "session";
      fields: { activeOrganizationId: "activeOrganizationId" };
    };
    member: {
      modelName: "workspaceMember";
      fields: { organizationId: "workspaceId" };
    };
    invitation: {
      modelName: "invitation";
      fields: { organizationId: "organizationId" };
    };
  };
};

type RefRefAuthOptions = Omit<BetterAuthOptions, "plugins" | "user"> & {
  user: NonNullable<BetterAuthOptions["user"]> & {
    additionalFields: typeof userAdditionalFields;
  };
  plugins: [
    DefaultOrganizationPlugin<RefRefOrganizationOptions>,
    ReturnType<typeof apiKey>,
  ];
};

export type Auth = BetterAuthInstance<RefRefAuthOptions> & {
  /**
   * The member leaves a Workspace, with the cleanup of a removal. See
   * `leaveWorkspace` in `getAuth`.
   */
  leaveWorkspace(userId: string, workspaceId: string): Promise<LeaveResult>;
};

/**
 * The result of `leaveWorkspace`: the Workspace that the user's sessions
 * move to, or why the user did not leave.
 */
export type LeaveResult =
  | { status: "left"; workspaceId: string }
  | { status: "last_owner" }
  | { status: "not_member" };

/**
 * Creates a Better Auth instance with the provided configuration
 */
export function getAuth(config: AuthConfig): Auth {
  const {
    baseURL,
    linkBaseURL,
    cookieSameSite = "lax",
    sendEmail,
    db,
    schema,
    enabledSocialAuth,
    enablePasswordAuth,
    google,
    logger,
    trustedOrigins,
    alwaysCheckOrigin = false,
  } = config;

  const hasMembership = async (
    database: Pick<DBType, "select">,
    userId: string,
  ) =>
    (
      await database
        .select({ id: schema.workspaceMember.id })
        .from(schema.workspaceMember)
        .where(eq(schema.workspaceMember.userId, userId))
        .limit(1)
    ).length > 0;

  // One creation at a time in this process. A creation holds a connection for
  // the lock and needs another for its writes. Concurrent creations could
  // otherwise hold every pooled connection and wait forever.
  let creations: Promise<unknown> = Promise.resolve();
  function queued<A>(work: () => Promise<A>): Promise<A> {
    const result = creations.then(work);
    creations = result.catch(() => undefined);
    return result;
  }

  // The lock serializes the Workspace creations of one user in every process.
  // `createOrganization` writes through the Better Auth adapter on other
  // connections, so the lock stays held until the creation returns.
  const lockUser = (tx: Pick<DBType, "execute">, userId: string) =>
    tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`default-organization:${userId}`}, 0))`,
    );

  const userNames = async (tx: Pick<DBType, "select">, userId: string) => {
    const [user] = await tx
      .select({ name: schema.user.name, email: schema.user.email })
      .from(schema.user)
      .where(eq(schema.user.id, userId));
    if (!user) throw new Error(`No user ${userId}`);
    return user;
  };

  // The Organization API applies the plugin's hooks and defaults. A server
  // call without headers acts for `userId`. The slug reads as the user's
  // name; its random suffix keeps it unique. A taken slug gets a new random
  // suffix, a few times at most.
  async function createOwnedWorkspace(
    userId: string,
    user: { name: string; email: string },
  ) {
    const create = () =>
      auth.api.createOrganization({
        body: {
          name: defaultWorkspaceName(user),
          slug: readableWorkspaceSlug(
            user.name.trim() || user.email.split("@")[0] || "workspace",
          ),
          userId,
        },
      });
    let organization: Awaited<ReturnType<typeof create>> | undefined;
    for (let attempt = 1; !organization; attempt++) {
      try {
        organization = await create();
      } catch (error) {
        if (attempt >= slugAttempts || !isSlugTaken(error)) throw error;
      }
    }
    return organization;
  }

  /**
   * Gives the user a personal Workspace, with the user as owner, when the
   * user has no `workspaceMember` row. Idempotent.
   */
  async function ensureDefaultOrganization(userId: string): Promise<void> {
    if (await hasMembership(db, userId)) return;
    return queued(() =>
      db.transaction(async (tx) => {
        await lockUser(tx, userId);
        if (await hasMembership(tx, userId)) return;
        const user = await userNames(tx, userId);
        const organization = await createOwnedWorkspace(userId, user);
        logger?.info("Created a personal Workspace", {
          userId,
          workspaceId: organization.id,
        });
      }),
    );
  }

  /**
   * The cleanup after the member `userId` left, or was removed from, the
   * Workspace `workspaceId`: the move of each session of the user with that
   * Workspace active, and of the last-used Workspace, to the user's own
   * Workspace: the oldest one that the user owns, else the oldest
   * membership. A user left with no membership gets a new personal
   * Workspace first. Returns that Workspace.
   */
  async function memberGone(userId: string, workspaceId: string) {
    const { workspaceMember, session, user } = schema;
    const ownWorkspace = async () => {
      const [own] = await db
        .select({ workspaceId: workspaceMember.workspaceId })
        .from(workspaceMember)
        .where(eq(workspaceMember.userId, userId))
        .orderBy(
          sql`${workspaceMember.role} = 'owner' desc`,
          asc(workspaceMember.createdAt),
          asc(workspaceMember.id),
        )
        .limit(1);
      return own?.workspaceId;
    };
    let own = await ownWorkspace();
    if (!own) {
      await ensureDefaultOrganization(userId);
      own = await ownWorkspace();
    }
    if (!own) throw new Error(`No Workspace for user ${userId}`);
    await Promise.all([
      db
        .update(session)
        .set({ activeOrganizationId: own })
        .where(
          and(
            eq(session.userId, userId),
            eq(session.activeOrganizationId, workspaceId),
          ),
        ),
      db
        .update(user)
        .set({ lastActiveOrganizationId: own })
        .where(
          and(
            eq(user.id, userId),
            eq(user.lastActiveOrganizationId, workspaceId),
          ),
        ),
    ]);
    return own;
  }

  /**
   * The member `userId` leaves the Workspace `workspaceId` with the cleanup
   * of a removal (`memberGone`). It refuses the last owner. The lock of the
   * Workspace row serializes the leaves of one Workspace, so two owners
   * cannot both leave.
   */
  async function leaveWorkspace(
    userId: string,
    workspaceId: string,
  ): Promise<LeaveResult> {
    const { workspace, workspaceMember } = schema;
    const left = await db.transaction(async (tx) => {
      await tx
        .select({ id: workspace.id })
        .from(workspace)
        .where(eq(workspace.id, workspaceId))
        .for("update");
      const ofWorkspace = eq(workspaceMember.workspaceId, workspaceId);
      const [member] = await tx
        .select({ role: workspaceMember.role })
        .from(workspaceMember)
        .where(and(ofWorkspace, eq(workspaceMember.userId, userId)));
      if (!member) return "not_member";
      if (
        member.role === "owner" &&
        (await tx.$count(
          workspaceMember,
          and(ofWorkspace, eq(workspaceMember.role, "owner")),
        )) === 1
      )
        return "last_owner";
      await tx
        .delete(workspaceMember)
        .where(and(ofWorkspace, eq(workspaceMember.userId, userId)));
      return "left";
    });
    if (left !== "left") return { status: left };
    const next = await memberGone(userId, workspaceId);
    logger?.info("A member left a Workspace", {
      userId,
      workspaceId,
      nextWorkspaceId: next,
    });
    return { status: "left", workspaceId: next };
  }

  /** `ensureDefaultOrganization` that only logs a failure. */
  async function repairDefaultOrganization(userId: string, when: string) {
    try {
      await ensureDefaultOrganization(userId);
    } catch (error) {
      logger?.error(`Failed to repair the personal Workspace at ${when}`, {
        userId,
        error,
      });
    }
  }

  // The social providers object of the enabled providers.
  const socialProviders = enabledSocialAuth.reduce(
    (acc, provider) => {
      if (provider === "google" && google) {
        return {
          ...acc,
          google: {
            clientId: google.clientId,
            clientSecret: google.clientSecret,
          },
        };
      }
      // Add more providers here as needed (github, etc.)
      return acc;
    },
    {} as Record<string, { clientId: string; clientSecret: string }>,
  );

  const instance = betterAuth({
    baseURL,
    socialProviders,
    database: drizzleAdapter(db, {
      provider: "pg",
      schema: {
        ...schema,
      },
    }),
    emailAndPassword: {
      enabled: enablePasswordAuth,
      // A password account signs in only with a verified email. Sign-up
      // answers without a session and sends the verification mail; a sign-in
      // with an unverified email answers 403 and sends it again.
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
      // The link opens the reset page of the auth app, which sends the token
      // with the new password to core. The `url` of Better Auth is on core.
      // The reset routes do not check `enabled`, and a reset gives a password
      // also to a user without one, so reset is off with password sign-in.
      sendResetPassword: enablePasswordAuth
        ? async ({ user, token }) => {
            const link = `${linkBaseURL}/reset-password?token=${encodeURIComponent(token)}`;
            await sendEmail("password reset", {
              to: user.email,
              subject: "Reset your RefRef password",
              html: await renderPasswordResetEmail(link),
              link,
            });
          }
        : undefined,
    },
    // Change email sends a verification mail to the new address. The link
    // opens the verification page of the auth app, which sends the token to
    // core. Without `sendChangeEmailConfirmation`, the old address gets no
    // mail.
    user: {
      changeEmail: { enabled: true },
      additionalFields: userAdditionalFields,
    },
    // The link opens the verification page of the auth app, which sends the
    // token to core and then opens `callbackURL`, the page that the sign-up,
    // or the request to send the mail again, named. A Google account arrives
    // verified and gets no mail.
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url, token }) => {
        const link = new URL(`${linkBaseURL}/verify-email`);
        link.searchParams.set("token", token);
        const callbackURL = new URL(url).searchParams.get("callbackURL");
        if (callbackURL) link.searchParams.set("callbackURL", callbackURL);
        const href = link.toString();
        await sendEmail("email verification", {
          to: user.email,
          subject: "Confirm your email address for RefRef",
          html: await renderEmailVerificationEmail(href),
          link: href,
        });
      },
    },
    // Better Auth limits only in production. The counts are in the
    // `rate_limit` table, so every core instance shares them. One
    // verification mail for each client IP a minute; the auth app and the
    // Console wait as long.
    rateLimit: {
      storage: "database",
      customRules: {
        "/send-verification-email": { window: 60, max: 1 },
        // Each page of each app reads the session: no count for it.
        "/get-session": false,
      },
    },
    trustedOrigins,
    // Better Auth 1.7.15 runs no `afterRemoveMember` hook for
    // `/organization/leave`, so a member who left would keep sessions on
    // that Workspace. Core's `workspace.leave` route runs `leaveWorkspace`
    // instead.
    disabledPaths: ["/organization/leave"],
    // A failed social sign-in returns to the callback page of the auth app,
    // not to the error page of core.
    onAPIError: { errorURL: `${linkBaseURL}/callback` },
    advanced: {
      database: { generateId: generateBetterAuthId },
      defaultCookieAttributes:
        cookieSameSite === "none"
          ? { sameSite: "none", secure: true }
          : undefined,
      ...(alwaysCheckOrigin
        ? { disableOriginCheck: false, disableCSRFCheck: false }
        : {}),
    },
    plugins: [
      organization({
        ac,
        roles,
        // A Project blocks the deletion of its Workspace, and the Better
        // Auth delete is not atomic. This rejects it before any change.
        disableOrganizationDeletion: true,
        // Only a verified email accepts, rejects, or reads an invitation.
        // Sign-up verifies the email, so the invited address is proven
        // before it joins.
        requireEmailVerificationOnInvitation: true,
        // The slug names the Workspace in no URL, and it does not change
        // after creation.
        organizationHooks: {
          beforeCreateOrganization: async ({ organization }) => {
            const { slug } = organization;
            if (slug !== undefined && !isValidWorkspaceSlug(slug))
              throw new APIError("BAD_REQUEST", {
                message:
                  "A Workspace slug uses lowercase letters, digits, and single hyphens.",
              });
          },
          beforeUpdateOrganization: async ({ organization }) => {
            if (organization.slug !== undefined)
              throw new APIError("BAD_REQUEST", {
                message: "A Workspace slug does not change after creation.",
              });
          },
          // A removal also moves the sessions of the removed user. Better
          // Auth deleted the row already, so a failure only logs: the
          // Workspace list and the next session creation repair the user.
          afterRemoveMember: async ({ member, organization }) => {
            try {
              await memberGone(member.userId, organization.id);
            } catch (error) {
              logger?.error("Failed to clean up after a member removal", {
                userId: member.userId,
                workspaceId: organization.id,
                error,
              });
            }
          },
        },
        schema: {
          organization: {
            modelName: "workspace",
          },
          session: {
            modelName: "session",
            fields: {
              activeOrganizationId: "activeOrganizationId",
            },
          },
          member: {
            modelName: "workspaceMember",
            fields: {
              organizationId: "workspaceId",
            },
          },
          invitation: {
            modelName: "invitation",
            fields: {
              organizationId: "organizationId",
            },
          },
        },
        async sendInvitationEmail({
          id,
          email,
          role,
          inviter,
          organization,
        }: Parameters<
          NonNullable<OrganizationOptions["sendInvitationEmail"]>
        >[0]) {
          // Better Auth accepts an invitation only for its email. The invitation
          // page of the auth app fills in the email from the link and locks it.
          const inviteLink = `${linkBaseURL}/accept-invitation/${id}?email=${encodeURIComponent(email)}`;
          const workspaceName = mailName(organization.name);
          await sendEmail("invitation", {
            to: email,
            subject: `Join ${workspaceName} on RefRef`,
            html: await renderInvitationEmail({
              workspaceName,
              role,
              inviterName: mailName(inviter.user.name),
              inviterEmail: inviter.user.email,
              inviteLink,
            }),
            link: inviteLink,
          });
        },
      }),
      apiKey(apiKeyConfigurations),
    ],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        // Each Console page load lists the Workspaces of the session, so the
        // list also repairs a signed-in user without a Workspace, such as
        // after a failed repair at sign-in.
        if (ctx.path === "/organization/list") {
          const session = await getSessionFromCtx(ctx);
          if (session)
            await repairDefaultOrganization(session.user.id, "Workspace list");
        }
        // The hook runs before Better Auth validates the body, which can be absent.
        const body: unknown = ctx.body;
        const configId =
          typeof body === "object" && body !== null && "configId" in body
            ? body.configId
            : undefined;
        // A key has permissions, which Better Auth accepts only from the
        // server. So the Console creates keys through core.
        if (ctx.path === "/api-key/create" && ctx.request)
          throw new APIError("BAD_REQUEST", {
            message: "Create API keys in the RefRef Console.",
          });
        if (ctx.path === "/api-key/create" && !apiKeyEnvironment(configId))
          throw new APIError("BAD_REQUEST", {
            message:
              'Choose the key environment: configId "sandbox" or "live".',
          });
      }),
    },
    databaseHooks: {
      user: {
        create: {
          after: async (user) => {
            // Better Auth runs this hook after the user row commits. A failure
            // fails the sign-up; the next session creation repairs the user.
            try {
              await ensureDefaultOrganization(user.id);
            } catch (error) {
              logger?.error(
                "Failed to create a personal Workspace at sign-up",
                { userId: user.id, error },
              );
              throw error;
            }
          },
        },
      },
      session: {
        create: {
          // The repair for a failed sign-up, or for a user who left the last
          // Workspace. It never blocks sign-in.
          after: (session) =>
            repairDefaultOrganization(session.userId, "session creation"),
        },
        update: {
          // The last-used Workspace follows each change of the active
          // Workspace through Better Auth: set-active (the Organization
          // switcher), accept-invitation, and create. These endpoints update
          // the session of the signed-in user in the context. Clearing the
          // active Workspace keeps the last one.
          before: async (data, context) => {
            const organizationId = data.activeOrganizationId;
            const session = context?.context.session;
            if (typeof organizationId !== "string" || !context || !session)
              return;
            await context.context.internalAdapter.updateUser(session.user.id, {
              lastActiveOrganizationId: organizationId,
            });
          },
        },
      },
    },
  }) as unknown as BetterAuthInstance<RefRefAuthOptions>;
  const auth: Auth = Object.assign(instance, {
    leaveWorkspace,
  });
  return auth;
}

// Export types
