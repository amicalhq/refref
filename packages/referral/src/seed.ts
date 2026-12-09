import { createHash } from "node:crypto";
import { schema, type DBType } from "@refref/coredb";
import {
  apiKeyPresetPermissions,
  apiKeyStatements,
  defaultWidgetConfig,
} from "@refref/types";
import { eq, inArray } from "drizzle-orm";
import { insertProject, serverNow } from "./programs.js";

/** The demo key reaches every Project with every permission. */
const demoKeyPermissions = JSON.stringify(
  apiKeyStatements(apiKeyPresetPermissions.full_access),
);

export const DEMO_IDS = {
  workspaceId: "ws_refref_demo",
  projectId: "prj_refref_demo",
  sandboxProjectId: "prj_refref_demo_sandbox",
  programId: "prg_refref_demo",
  apiKeyId: "aki_refref_demo",
  ruleId: "bfr_refref_demo_sale",
  termsId: "rtv_refref_demo_sale_v1",
} as const;

type DemoOptions = {
  apiKey: string;
  clientSecret: string;
  landingPageUrl: string;
  /**
   * An existing Workspace that gets the demo Project, for example the
   * Workspace of a Console user. Without it, the seed creates the Workspace
   * `DEMO_IDS.workspaceId`.
   */
  workspaceId?: string;
};

/** The landing page of the demo Program: the signup page of the demo store. */
export const demoLandingUrl = "http://localhost:3003/signup";

/** Creates configuration only: facts, sources, identities and earnings enter through their APIs. */
export async function seedDemoData(db: DBType, options: DemoOptions) {
  if (options.apiKey.length < 32 || options.clientSecret.length < 32)
    throw new Error(
      "Demo API key and Project secret must each have at least 32 characters.",
    );
  const landing = new URL(options.landingPageUrl);
  if (!["http:", "https:"].includes(landing.protocol))
    throw new Error("Demo landing URL must use HTTP(S).");
  const keyHash = createHash("sha256")
    .update(options.apiKey)
    .digest("base64url");
  // Repeatable: the Sandbox secret follows from the configured Live secret.
  const sandboxSecret = createHash("sha256")
    .update(`sandbox:${options.clientSecret}`)
    .digest("hex");
  const workspaceId = options.workspaceId ?? DEMO_IDS.workspaceId;
  await db.transaction(async (tx) => {
    const [existingKey] = await tx
      .select()
      .from(schema.apikey)
      .where(eq(schema.apikey.id, DEMO_IDS.apiKeyId));
    const [existingSecret] = await tx
      .select()
      .from(schema.projectSecrets)
      .where(eq(schema.projectSecrets.projectId, DEMO_IDS.projectId));
    if (
      (existingKey && existingKey.key !== keyHash) ||
      (existingSecret && existingSecret.clientSecret !== options.clientSecret)
    )
      throw new Error(
        "Existing demo credentials differ. Seed does not rotate or overwrite credentials.",
      );
    if (!options.workspaceId)
      await tx
        .insert(schema.workspace)
        .values({ id: workspaceId, name: "RefRef Demo", slug: "refref-demo" })
        .onConflictDoNothing({ target: schema.workspace.id });
    const [project] = await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, DEMO_IDS.projectId));
    // The Console setup path, with fixed values. The demo store uses the
    // Live Project.
    if (!project)
      await insertProject(
        tx,
        { name: "ACME", url: landing.origin },
        {
          workspaceId,
          author: "system:seed",
          live: {
            projectId: DEMO_IDS.projectId,
            slug: "acme-demo",
            clientSecret: options.clientSecret,
          },
          sandbox: {
            projectId: DEMO_IDS.sandboxProjectId,
            slug: "acme-demo-sandbox",
            clientSecret: sandboxSecret,
          },
        },
      );
    // The ACME brand, which both Projects of the pair share.
    await tx
      .update(schema.project)
      .set({ brandColor: "#3b82f6" })
      .where(
        inArray(schema.project.id, [
          DEMO_IDS.projectId,
          DEMO_IDS.sandboxProjectId,
        ]),
      );
    // A Live key: it reaches the Live Project only.
    await tx
      .insert(schema.apikey)
      .values({
        id: DEMO_IDS.apiKeyId,
        name: "Demo integration",
        referenceId: workspaceId,
        configId: "live",
        key: keyHash,
        enabled: true,
        rateLimitEnabled: false,
        requestCount: 0,
        permissions: demoKeyPermissions,
      })
      .onConflictDoUpdate({
        target: schema.apikey.id,
        set: { permissions: demoKeyPermissions },
      });
    const config = {
      schemaVersion: 1,
      brandConfig: { landingPageUrl: landing.href },
      widgetConfig: {
        ...defaultWidgetConfig,
        referralLink: "",
      },
    } as const;
    // The Program pays its referrer 20% of each sale in cash, for life.
    await tx
      .insert(schema.program)
      .values({
        id: DEMO_IDS.programId,
        projectId: DEMO_IDS.projectId,
        name: "ACME referrals",
        kind: "referral",
        status: "active",
        config,
      })
      .onConflictDoNothing({ target: schema.program.id });
    await tx
      .insert(schema.benefitRule)
      .values({
        id: DEMO_IDS.ruleId,
        projectId: DEMO_IDS.projectId,
        programId: DEMO_IDS.programId,
        programKind: "referral",
        eventType: "purchase",
        beneficiaryRole: "referrer",
        purpose: "primary",
        name: "Demo sale reward",
        initialEffectiveAt: await serverNow(tx),
      })
      .onConflictDoNothing({ target: schema.benefitRule.id });
    const [rule] = await tx
      .select()
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.id, DEMO_IDS.ruleId));
    if (!rule) throw new Error("Demo rule insert returned no row.");
    await tx
      .insert(schema.rewardTermsVersion)
      .values({
        id: DEMO_IDS.termsId,
        projectId: DEMO_IDS.projectId,
        ruleId: rule.id,
        programId: DEMO_IDS.programId,
        beneficiaryRole: "referrer",
        benefitKind: "cash",
        version: 1,
        publishedAt: rule.initialEffectiveAt,
        effectiveAt: rule.initialEffectiveAt,
        enabled: true,
        calculation: "percentage",
        rateBps: 2000,
        durationMode: "lifetime",
        author: "system:seed",
        changeNote: "Initial demo sale reward",
      })
      .onConflictDoNothing({ target: schema.rewardTermsVersion.id });
  });
  return { ...DEMO_IDS, workspaceId };
}
