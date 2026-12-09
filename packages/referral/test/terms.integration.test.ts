import { setTimeout } from "node:timers/promises";
import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createWorkspaceProject,
  migratedDatabase,
} from "../../coredb/test/tenant-world.js";
import {
  createBenefitRule,
  publishRewardTerms,
  renameBenefitRule,
} from "../src/terms.js";
import {
  principalRef,
  type Principal,
  type ReferralError,
} from "../src/service.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let client: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let sequence = 0;
beforeAll(async () => {
  cluster = await startPostgres();
  client = await migratedDatabase(cluster, "terms");
  db = drizzle(client, { schema });
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

async function accepted<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
) {
  return Effect.runPromise(operation.pipe(Effect.provideService(Database, db)));
}
async function rejected<A>(
  operation: Effect.Effect<A, ReferralError, Database>,
  code: ReferralError["code"],
) {
  const result = await Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => ({ ok: false, code: error.code }),
        onSuccess: () => ({ ok: true }),
      }),
      Effect.provideService(Database, db),
    ),
  );
  expect(result).toEqual({ ok: false, code });
}
async function fixture() {
  const { workspaceId, projectId, programId } = await createWorkspaceProject(
    client,
    `terms-${++sequence}`,
  );
  const principal: Principal = {
    workspaceId,
    kind: "user",
    id: "benefit-admin",
  };
  return { principal, projectId, programId };
}
const terms = {
  benefitKind: "cash",
  calculation: "fixed",
  fixedAmountMinor: "1000",
  currency: "USD",
  currencyExponent: 2,
  durationMode: "once",
  changeNote: "Initial reward",
};
const createInput = (f: Awaited<ReturnType<typeof fixture>>) => ({
  projectId: f.projectId,
  programId: f.programId,
  eventType: "purchase",
  beneficiaryRole: "referrer",
  purpose: "primary",
  name: "Sale reward",
  terms,
});
const versions = (ruleId: string) =>
  db
    .select()
    .from(schema.rewardTermsVersion)
    .where(eq(schema.rewardTermsVersion.ruleId, ruleId))
    .orderBy(schema.rewardTermsVersion.version);

describe("immutable reward terms that take effect at publication", () => {
  it("creates the stable rule and first terms atomically at server publication time", async () => {
    const f = await fixture();
    const created = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    const [rule] = await db
      .select()
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.id, created.ruleId));
    const [version] = await db
      .select()
      .from(schema.rewardTermsVersion)
      .where(eq(schema.rewardTermsVersion.id, created.termsVersionId));
    expect(created.version).toBe(1);
    expect(created.effectiveAt).toBe(created.publishedAt);
    expect(rule?.initialEffectiveAt.toISOString()).toBe(created.effectiveAt);
    expect(rule).toMatchObject({ purpose: "primary", name: "Sale reward" });
    expect(version).toMatchObject({
      fixedAmountMinor: 1000n,
      author: principalRef(f.principal),
      benefitKind: "cash",
      beneficiaryRole: "referrer",
    });
  });
  it("rejects any effectiveAt, incompatible signup terms, referee cash, and an unknown role without leaving a rule", async () => {
    const f = await fixture();
    for (const effectiveAt of [
      "2000-01-01T00:00:00Z",
      new Date(Date.now() + 60_000).toISOString(),
    ])
      await rejected(
        createBenefitRule(f.principal, {
          ...createInput(f),
          terms: { ...terms, effectiveAt },
        }),
        "invalid",
      );
    await rejected(
      createBenefitRule(f.principal, {
        ...createInput(f),
        eventType: "signup",
        terms: {
          benefitKind: "cash",
          calculation: "percentage",
          rateBps: 500,
          changeNote: "Invalid signup",
        },
      }),
      "invalid",
    );
    // Cash is for the referrer role only; `customer` is not a role.
    for (const beneficiaryRole of ["referee", "customer"])
      await rejected(
        createBenefitRule(f.principal, { ...createInput(f), beneficiaryRole }),
        "invalid",
      );
    expect(
      await db
        .select()
        .from(schema.benefitRule)
        .where(eq(schema.benefitRule.projectId, f.projectId)),
    ).toHaveLength(0);
  });
  it("preserves stable rule identity while changing duration, rate and enabled state", async () => {
    const f = await fixture();
    const initial = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    const [before] = await db
      .select()
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.id, initial.ruleId));
    const updated = await accepted(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: initial.ruleId,
        terms: {
          benefitKind: "credit",
          calculation: "percentage",
          rateBps: 0,
          durationMode: "lifetime",
          enabled: false,
          changeNote: "Disable from now on",
        },
      }),
    );
    expect(updated.version).toBe(2);
    expect(updated.ruleId).toBe(initial.ruleId);
    // Publication right after creation still takes effect strictly later.
    expect(updated.effectiveAt).toBe(updated.publishedAt);
    expect(Date.parse(updated.effectiveAt)).toBeGreaterThan(
      Date.parse(initial.effectiveAt),
    );
    expect((await versions(initial.ruleId)).map((v) => v.benefitKind)).toEqual([
      "cash",
      "credit",
    ]);
    const [after] = await db
      .select()
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.id, initial.ruleId));
    expect(after).toEqual(before);
    await expect(
      db
        .update(schema.rewardTermsVersion)
        .set({ enabled: false })
        .where(eq(schema.rewardTermsVersion.id, initial.termsVersionId)),
    ).rejects.toThrow();
  });
  it("checks the immutable rule's event type and role on every publication", async () => {
    const f = await fixture();
    const created = await accepted(
      createBenefitRule(f.principal, {
        ...createInput(f),
        eventType: "signup",
      }),
    );
    await rejected(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: created.ruleId,
        terms: { ...terms, durationMode: "lifetime" },
      }),
      "invalid",
    );
    await rejected(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: created.ruleId,
        terms: {
          benefitKind: "cash",
          calculation: "percentage_discount",
          rateBps: 1000,
          changeNote: "Wrong kind",
        },
      }),
      "invalid",
    );
    const referee = await accepted(
      createBenefitRule(f.principal, {
        ...createInput(f),
        eventType: "signup",
        beneficiaryRole: "referee",
        terms: { ...terms, benefitKind: "credit" },
      }),
    );
    await rejected(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: referee.ruleId,
        terms,
      }),
      "invalid",
    );
    const other = await fixture();
    await rejected(
      publishRewardTerms(other.principal, {
        projectId: other.projectId,
        ruleId: created.ruleId,
        terms,
      }),
      "not_found",
    );
  });
  it("serializes concurrent publication versions without replacing prior terms", async () => {
    const f = await fixture();
    const initial = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    const results = await Promise.all(
      [1, 2, 3].map((index) =>
        accepted(
          publishRewardTerms(f.principal, {
            projectId: f.projectId,
            ruleId: initial.ruleId,
            terms: { ...terms, fixedAmountMinor: String(index) },
          }),
        ),
      ),
    );
    expect(results.map((row) => row.version).sort()).toEqual([2, 3, 4]);
    const published = await versions(initial.ruleId);
    expect(published).toHaveLength(4);
    // Each version takes effect at its publication, strictly after the one
    // before.
    for (const [index, version] of published.entries()) {
      expect(version.effectiveAt).toEqual(version.publishedAt);
      const previous = published[index - 1];
      if (previous)
        expect(version.effectiveAt.getTime()).toBeGreaterThan(
          previous.effectiveAt.getTime(),
        );
    }
  });
  it("publishes 1 ms after a latest version that is not before the server clock", async () => {
    const f = await fixture();
    const initial = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    const [first] = await versions(initial.ruleId);
    if (!first) throw new Error("Initial terms version missing.");
    // A latest version one minute ahead always takes the +1 ms branch.
    const ahead = new Date(Date.now() + 60_000);
    await db.insert(schema.rewardTermsVersion).values({
      ...first,
      id: `${first.id}-ahead`,
      version: 2,
      publishedAt: ahead,
      effectiveAt: ahead,
    });
    const published = await accepted(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: initial.ruleId,
        terms,
      }),
    );
    expect(published.version).toBe(3);
    expect(published.effectiveAt).toBe(published.publishedAt);
    expect(Date.parse(published.effectiveAt)).toBe(ahead.getTime() + 1);
  });
  it("timestamps publication after waiting for the shared earning boundary", async () => {
    const f = await fixture();
    const initial = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    let release!: () => void;
    let acquired!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const ready = new Promise<void>((resolve) => {
      acquired = resolve;
    });
    const reader = db.transaction(async (tx) => {
      await tx
        .select()
        .from(schema.benefitRule)
        .where(eq(schema.benefitRule.id, initial.ruleId))
        .for("share");
      acquired();
      await released;
      const [clock] = await tx.execute<{ now: string }>(
        sql`SELECT date_trunc('milliseconds', clock_timestamp())::text AS now`,
      );
      if (!clock) throw new Error("Database clock returned no row.");
      return new Date(clock.now);
    });
    await ready;
    const publishing = accepted(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: initial.ruleId,
        terms,
      }),
    );
    await setTimeout(100);
    release();
    const releasedAt = await reader;
    const published = await publishing;
    // The publisher reads the clock only after the share lock is released.
    expect(Date.parse(published.publishedAt)).toBeGreaterThanOrEqual(
      releasedAt.getTime(),
    );
  });
  it("keeps one primary rule per slot and lets bonus rules share it", async () => {
    const f = await fixture();
    await accepted(createBenefitRule(f.principal, createInput(f)));
    await rejected(
      createBenefitRule(f.principal, {
        ...createInput(f),
        name: "Second primary",
      }),
      "conflict",
    );
    for (const name of ["Launch bonus", "Holiday bonus"])
      await accepted(
        createBenefitRule(f.principal, {
          ...createInput(f),
          purpose: "bonus",
          name,
        }),
      );
    // A primary rule of another role or event type has its own slot.
    await accepted(
      createBenefitRule(f.principal, {
        ...createInput(f),
        eventType: "signup",
      }),
    );
    expect(
      await db
        .select({ purpose: schema.benefitRule.purpose })
        .from(schema.benefitRule)
        .where(eq(schema.benefitRule.projectId, f.projectId)),
    ).toHaveLength(4);
  });
  it("admits only the roles of the Program kind", async () => {
    const f = await fixture();
    // The fixture Program is a referral Program.
    await rejected(
      createBenefitRule(f.principal, {
        ...createInput(f),
        beneficiaryRole: "subject",
      }),
      "invalid",
    );
    const loyalty = await createLoyaltyProgram(db, f.projectId, []);
    for (const beneficiaryRole of ["referrer", "referee"])
      await rejected(
        createBenefitRule(f.principal, {
          ...createInput(f),
          programId: loyalty,
          beneficiaryRole,
          terms: { ...terms, benefitKind: "credit" },
        }),
        "invalid",
      );
    // A subject rule names a tenant-defined type and may pay cash.
    const created = await accepted(
      createBenefitRule(f.principal, {
        ...createInput(f),
        programId: loyalty,
        eventType: "custom_review",
        beneficiaryRole: "subject",
        name: "Review reward",
      }),
    );
    expect(
      await db
        .select({
          eventType: schema.benefitRule.eventType,
          beneficiaryRole: schema.benefitRule.beneficiaryRole,
        })
        .from(schema.benefitRule)
        .where(eq(schema.benefitRule.id, created.ruleId)),
    ).toEqual([{ eventType: "custom_review", beneficiaryRole: "subject" }]);
    // A reserved name is refused for every Program.
    await rejected(
      createBenefitRule(f.principal, {
        ...createInput(f),
        programId: loyalty,
        eventType: "review",
        beneficiaryRole: "subject",
      }),
      "invalid",
    );
  });
  it("renames a rule and keeps its ID and versions", async () => {
    const f = await fixture();
    const created = await accepted(
      createBenefitRule(f.principal, createInput(f)),
    );
    await accepted(
      publishRewardTerms(f.principal, {
        projectId: f.projectId,
        ruleId: created.ruleId,
        terms: { ...terms, fixedAmountMinor: "2000" },
      }),
    );
    const before = await versions(created.ruleId);
    expect(
      await accepted(
        renameBenefitRule(f.principal, {
          projectId: f.projectId,
          ruleId: created.ruleId,
          name: "Sale reward",
        }),
      ),
    ).toEqual({ ruleId: created.ruleId, name: "Sale reward" });
    const [rule] = await db
      .select()
      .from(schema.benefitRule)
      .where(eq(schema.benefitRule.id, created.ruleId));
    expect(rule).toMatchObject({
      id: created.ruleId,
      name: "Sale reward",
      purpose: "primary",
    });
    expect(await versions(created.ruleId)).toEqual(before);
    await rejected(
      renameBenefitRule(f.principal, {
        projectId: f.projectId,
        ruleId: created.ruleId,
        name: "  ",
      }),
      "invalid",
    );
    const other = await fixture();
    await rejected(
      renameBenefitRule(other.principal, {
        projectId: other.projectId,
        ruleId: created.ruleId,
        name: "Taken",
      }),
      "not_found",
    );
  });
});
