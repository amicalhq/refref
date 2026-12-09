import { drizzle, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import type postgres from "postgres";
import { defaultWidgetConfig, type ProgramKind } from "@refref/types";
import * as schema from "../src/schema.js";
import type { startPostgres } from "./disposable-postgres.js";

type Cluster = Awaited<ReturnType<typeof startPostgres>>;

/** Creates a database with the tracked migration chain and connects to it. */
export async function migratedDatabase(cluster: Cluster, name: string) {
  await cluster.createMigratedDatabase(name);
  return cluster.connect(name);
}

/** Historical configuration time; facts created later can bind to it. */
export const tenantWorldStart = new Date("2024-01-01T00:00:00.000Z");

function projectRecords(key: string, workspaceId: string) {
  const id = (name: string) => `${key}-${name}`;
  return {
    key,
    workspaceId,
    projectId: id("project"),
    sandboxProjectId: id("sandbox"),
    sandboxSlug: id("sandbox"),
    clientId: id("client"),
    clientSecret: id("signing-secret"),
    policyVersionId: id("policy"),
    sourceNamespaceId: id("namespace"),
    programId: id("program"),
    // The enrolled participant that owns the code.
    referrerParticipantId: id("referrer"),
    referrerExternalId: id("external-referrer"),
    enrollmentId: id("enrollment"),
    refCodeId: id("ref-code"),
    refCode: id("code"),
    reflinkId: id("reflink"),
    slug: id("slug"),
    landingPageUrl: `https://${key}.example.test/landing`,
    // A participant with no facts yet; its facts can bind it as the referee.
    refereeParticipantId: id("referee"),
    refereeExternalId: id("external-referee"),
    handleId: id("handle"),
    touchId: id("touch"),
    signupRuleId: id("signup-rule"),
    purchaseRuleId: id("purchase-rule"),
  };
}
export type TenantProject = ReturnType<typeof projectRecords>;

type Role = "owner" | "admin" | "member";
function consoleUser(workspaceId: string, key: string, role: Role) {
  return {
    userId: `${key}-user`,
    memberId: `${key}-member`,
    workspaceId,
    role,
  };
}
export type ConsoleUser = ReturnType<typeof consoleUser>;

/**
 * Inserts the Live Project with its Sandbox, and the Live
 * Project's signing secret and active Program. The Sandbox has no other rows.
 */
async function insertProjectSetup(
  db: PostgresJsDatabase<typeof schema>,
  p: TenantProject,
  programKind: ProgramKind = "referral",
) {
  const label = p.key.toUpperCase();
  const url = `https://${p.key}.example.test`;
  await db.transaction(async (tx) => {
    await tx.insert(schema.project).values({
      id: p.projectId,
      workspaceId: p.workspaceId,
      environment: "live",
      name: `Project ${label}`,
      slug: p.key,
      url,
    });
    await tx.insert(schema.project).values({
      id: p.sandboxProjectId,
      workspaceId: p.workspaceId,
      environment: "sandbox",
      liveProjectId: p.projectId,
      name: `Project ${label}`,
      slug: p.sandboxSlug,
      url,
    });
  });
  await db.insert(schema.projectSecrets).values({
    projectId: p.projectId,
    clientId: p.clientId,
    clientSecret: p.clientSecret,
  });
  await db.insert(schema.program).values({
    id: p.programId,
    projectId: p.projectId,
    name: `Program ${label}`,
    kind: programKind,
    status: "active",
    config: {
      schemaVersion: 1,
      widgetConfig: defaultWidgetConfig,
      brandConfig: {
        landingPageUrl: p.landingPageUrl,
      },
    },
  });
}

async function insertProject(
  db: PostgresJsDatabase<typeof schema>,
  p: TenantProject,
) {
  const label = p.key.toUpperCase();
  const author = "system:seed";
  await insertProjectSetup(db, p);
  await db.insert(schema.attributionPolicyVersion).values({
    id: p.policyVersionId,
    projectId: p.projectId,
    version: 1,
    publishedAt: tenantWorldStart,
    effectiveAt: tenantWorldStart,
    author,
    changeNote: "Historical policy",
  });
  // The API source exists from the start of history, so the historical
  // signups that the API receives can bind.
  await db.insert(schema.sourceNamespace).values({
    id: p.sourceNamespaceId,
    projectId: p.projectId,
    provider: "api",
    accountKey: "default",
    createdAt: tenantWorldStart,
  });
  const provenance = { principal: author, operation: "tenant-world" } as const;
  await db.insert(schema.participant).values([
    {
      id: p.referrerParticipantId,
      projectId: p.projectId,
      kind: "individual",
      externalId: p.referrerExternalId,
      name: `Referrer ${label}`,
      provenance,
    },
    {
      id: p.refereeParticipantId,
      projectId: p.projectId,
      kind: "individual",
      externalId: p.refereeExternalId,
      name: `Referee ${label}`,
      provenance,
    },
  ]);
  await db.insert(schema.programEnrollment).values({
    id: p.enrollmentId,
    projectId: p.projectId,
    participantId: p.referrerParticipantId,
    programId: p.programId,
    startsAt: tenantWorldStart,
  });
  await db.insert(schema.referralCode).values({
    id: p.refCodeId,
    projectId: p.projectId,
    code: p.refCode,
    participantId: p.referrerParticipantId,
    programId: p.programId,
  });
  await db.insert(schema.referralLink).values({
    id: p.reflinkId,
    projectId: p.projectId,
    slug: p.slug,
    refCodeId: p.refCodeId,
  });
  // A server-observed click on the referee's browser handle, as capture
  // records it, and the identification of that handle to the referee.
  await db
    .insert(schema.handle)
    .values({ id: p.handleId, projectId: p.projectId, kind: "browser" });
  await db.insert(schema.touch).values({
    id: p.touchId,
    projectId: p.projectId,
    kind: "click",
    refCodeId: p.refCodeId,
    enrollmentId: p.enrollmentId,
    participantId: p.referrerParticipantId,
    programId: p.programId,
    occurredAt: tenantWorldStart,
    receivedAt: tenantWorldStart,
    sourceKey: p.touchId,
    handoffDigest: p.touchId,
    handleId: p.handleId,
    attachedAt: tenantWorldStart,
  });
  await db.insert(schema.identification).values({
    projectId: p.projectId,
    handleId: p.handleId,
    participantId: p.refereeParticipantId,
    identifiedAt: tenantWorldStart,
    principal: author,
  });
  for (const [ruleId, eventType] of [
    [p.signupRuleId, "signup"],
    [p.purchaseRuleId, "purchase"],
  ] as const) {
    await db.insert(schema.benefitRule).values({
      id: ruleId,
      projectId: p.projectId,
      programId: p.programId,
      eventType,
      beneficiaryRole: "referrer",
      purpose: "primary",
      name: `${eventType} reward`,
      initialEffectiveAt: tenantWorldStart,
    });
    await db.insert(schema.rewardTermsVersion).values({
      projectId: p.projectId,
      programId: p.programId,
      ruleId,
      beneficiaryRole: "referrer",
      // Account credit, which the product grants, so a Reward can take a
      // fulfillment.
      benefitKind: "credit",
      version: 1,
      publishedAt: tenantWorldStart,
      effectiveAt: tenantWorldStart,
      enabled: true,
      calculation: "fixed",
      fixedAmountMinor: 100n,
      currency: "USD",
      currencyExponent: 2,
      durationMode: "once",
      author,
      changeNote: "Historical terms",
    });
  }
}

/**
 * Two Workspaces and three Projects from a migrated database: Workspace A
 * owns sibling Projects P1 and P2, and Workspace B owns P3. Each Project has
 * the same configuration shape, so every ID has a foreign counterpart.
 * Configuration is inserted directly; create facts through the shared services.
 */
export async function createTenantWorld(client: postgres.Sql) {
  const db = drizzle(client, { schema });
  const workspaceA = "workspace-a";
  const workspaceB = "workspace-b";
  await db.insert(schema.workspace).values([
    // Better Auth gives every Workspace a slug.
    { id: workspaceA, name: "Workspace A", slug: "workspace-a" },
    { id: workspaceB, name: "Workspace B", slug: "workspace-b" },
  ]);
  const users = {
    ownerA: consoleUser(workspaceA, "owner-a", "owner"),
    adminA: consoleUser(workspaceA, "admin-a", "admin"),
    memberA: consoleUser(workspaceA, "member-a", "member"),
    ownerB: consoleUser(workspaceB, "owner-b", "owner"),
  };
  for (const user of Object.values(users)) {
    await db.insert(schema.user).values({
      id: user.userId,
      name: user.userId,
      email: `${user.userId}@example.test`,
      emailVerified: true,
    });
    await db.insert(schema.workspaceMember).values({
      id: user.memberId,
      workspaceId: user.workspaceId,
      userId: user.userId,
      role: user.role,
    });
  }
  const world = {
    workspaceA,
    workspaceB,
    users,
    p1: projectRecords("p1", workspaceA),
    p2: projectRecords("p2", workspaceA),
    p3: projectRecords("p3", workspaceB),
  };
  for (const project of [world.p1, world.p2, world.p3])
    await insertProject(db, project);
  return world;
}
export type TenantWorld = Awaited<ReturnType<typeof createTenantWorld>>;

/**
 * A loyalty Program of the Project, with `participantIds`
 * enrolled from the start of history.
 */
export async function createLoyaltyProgram(
  db: PostgresJsDatabase<typeof schema>,
  projectId: string,
  participantIds: string[],
) {
  const programId = `${projectId}-loyalty`;
  await db
    .insert(schema.program)
    .values({
      id: programId,
      projectId,
      kind: "loyalty",
      name: "Points",
      status: "active",
    })
    .onConflictDoNothing();
  for (const participantId of participantIds)
    await db.insert(schema.programEnrollment).values({
      projectId,
      participantId,
      programId,
      startsAt: tenantWorldStart,
    });
  return programId;
}

/**
 * A new Workspace that owns one Project with its signing secret and one
 * active Program, and no other configuration. A suite that needs a separate
 * Project for each test passes a unique key. The key is also the Project slug.
 * A suite can give all its Projects one signing secret to sign tokens with.
 */
export async function createWorkspaceProject(
  client: postgres.Sql,
  key: string,
  clientSecret = `${key}-signing-secret`,
  programKind: ProgramKind = "referral",
) {
  const db = drizzle(client, { schema });
  const p = { ...projectRecords(key, `${key}-workspace`), clientSecret };
  await db.insert(schema.workspace).values({
    id: p.workspaceId,
    name: `Workspace ${key}`,
    slug: p.workspaceId,
  });
  await insertProjectSetup(db, p, programKind);
  const { workspaceId, projectId, sandboxProjectId, programId } = p;
  return {
    workspaceId,
    projectId,
    sandboxProjectId,
    programId,
    landingPageUrl: p.landingPageUrl,
  };
}

/**
 * Row count and content digest per public table; any write changes a digest.
 * The request limit counts are not data: each request writes them.
 */
export async function tableChecksums(client: postgres.Sql) {
  const tables = await client<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables
    WHERE schemaname = 'public'
      AND tablename NOT IN ('request_limit', 'rate_limit')
    ORDER BY tablename`;
  const rows = await client.unsafe<{ name: string; digest: string }[]>(
    tables
      .map(
        ({ name }) =>
          `SELECT '${name}' AS name, count(*) || ':' || md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS digest FROM "${name}" t`,
      )
      .join(" UNION ALL "),
  );
  return Object.fromEntries(rows.map((row) => [row.name, row.digest]));
}
