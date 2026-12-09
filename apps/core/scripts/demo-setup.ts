/**
 * Prepares the demo of a local RefRef, without manual steps:
 *
 * 1. A Console user with a verified email, through Better Auth: the sign-up
 *    and the verification that the auth app does. Sign-up gives the user a
 *    personal Workspace.
 * 2. The demo configuration of `@refref/referral` in that Workspace: the
 *    ACME Project (Live and Sandbox), a Live API key, the Project client
 *    secret, and an active referral Program that pays its referrer 20% of
 *    each sale.
 *
 * The demo store (`apps/acme`) uses the same API key and client secret. The
 * script is repeatable. It needs a migrated database (`DATABASE_URL`) and
 * the auth variables of core. The defaults below are for local use only:
 * set your own values wherever another person can reach the services.
 */
import "dotenv/config";
import { authConfigFromEnv, getAuth } from "@refref/auth";
import { schema } from "@refref/coredb";
import { demoLandingUrl, seedDemoData } from "@refref/referral/seed";
import { asc, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { parseEnv } from "../src/env.js";

const demo = {
  email: process.env.REFREF_DEMO_EMAIL || "demo@example.com",
  password: process.env.REFREF_DEMO_PASSWORD || "refref-demo-password",
  apiKey:
    process.env.REFREF_SEED_API_KEY || "refref-demo-api-key-for-local-use-only",
  clientSecret:
    process.env.REFREF_SEED_CLIENT_SECRET ||
    "refref-demo-client-secret-for-local-use-only",
  landingPageUrl: process.env.REFREF_SEED_LANDING_URL || demoLandingUrl,
};

const env = parseEnv(process.env);
const client = postgres(env.DATABASE_URL, { onnotice: () => undefined });
const db = drizzle(client, { schema });

// The verification link of the demo user. Core writes the link of every
// other user to its log.
let verificationLink: string | undefined;
const auth = getAuth(
  authConfigFromEnv(env, {
    db,
    schema,
    logger: { info: () => undefined, error: console.error },
    sendEmail: (_kind, email) => {
      verificationLink = email.link;
      return Promise.resolve();
    },
  }),
);

const demoUser = async () =>
  (
    await db
      .select({ id: schema.user.id, verified: schema.user.emailVerified })
      .from(schema.user)
      .where(eq(schema.user.email, demo.email))
  )[0];

try {
  if (!(await demoUser()))
    await auth.api.signUpEmail({
      body: { name: "Demo", email: demo.email, password: demo.password },
    });
  let user = await demoUser();
  if (!user) throw new Error("The demo user was not created.");
  if (!user.verified) {
    if (!verificationLink)
      await auth.api.sendVerificationEmail({ body: { email: demo.email } });
    const token =
      verificationLink && new URL(verificationLink).searchParams.get("token");
    if (!token) throw new Error("The demo user got no verification link.");
    await auth.api.verifyEmail({ query: { token } });
    user = await demoUser();
    if (!user?.verified) throw new Error("The demo user is not verified.");
  }
  const [membership] = await db
    .select({ workspaceId: schema.workspaceMember.workspaceId })
    .from(schema.workspaceMember)
    .where(eq(schema.workspaceMember.userId, user.id))
    .orderBy(asc(schema.workspaceMember.createdAt))
    .limit(1);
  if (!membership) throw new Error("The demo user has no Workspace.");
  const ids = await seedDemoData(db, {
    apiKey: demo.apiKey,
    clientSecret: demo.clientSecret,
    landingPageUrl: demo.landingPageUrl,
    workspaceId: membership.workspaceId,
  });
  console.log(
    [
      "The RefRef demo is ready.",
      `  Console:    ${env.APP_URL} (sign in as ${demo.email})`,
      `  Demo store: ${new URL(demo.landingPageUrl).origin}`,
      `  Workspace:  ${ids.workspaceId}`,
      `  Project:    ${ids.projectId} (Sandbox: ${ids.sandboxProjectId})`,
      `  Program:    ${ids.programId}`,
    ].join("\n"),
  );
} finally {
  await client.end({ timeout: 5 });
}
