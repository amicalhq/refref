import { schema, type DBType } from "@refref/coredb";
import { Database } from "@refref/coredb/effect";
import { defaultWidgetConfig } from "@refref/types";
import { and, eq, sql as raw } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import { Effect } from "effect";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startPostgres } from "../../coredb/test/disposable-postgres.js";
import {
  createLoyaltyProgram,
  createTenantWorld,
  migratedDatabase,
  tableChecksums,
  tenantWorldStart,
  type TenantProject,
} from "../../coredb/test/tenant-world.js";
import { processRewardBatch } from "../src/earning.js";
import { intakeEvent } from "../src/events.js";
import { processAttributionBatch } from "../src/processing.js";
import { voidReward } from "../src/rewards.js";
import type { Principal, ReferralError } from "../src/service.js";
import { widgetReferrals, widgetRewards } from "../src/widget-activity.js";
import { initializeWidget } from "../src/widget.js";
import {
  accepted,
  identifiedClick,
  later,
  processed,
  seedTenantFacts,
} from "./tenant-facts.js";

let cluster: Awaited<ReturnType<typeof startPostgres>> | undefined;
let sql: ReturnType<Awaited<ReturnType<typeof startPostgres>>["connect"]>;
let db: DBType;
let world: Awaited<ReturnType<typeof seedTenantFacts>>;
beforeAll(async () => {
  cluster = await startPostgres();
  sql = await migratedDatabase(cluster, "widget_activity");
  db = drizzle(sql, { schema });
  world = await seedTenantFacts(db, await createTenantWorld(sql));
}, 60_000);
afterAll(async () => {
  await cluster?.close();
});

/** The principal of a Widget route: `system:widget` in the Workspace. */
const widget = (p: TenantProject): Principal => ({
  workspaceId: p.workspaceId,
  kind: "system",
  id: "widget",
});
const referrer = (p: TenantProject) => ({
  kind: "individual" as const,
  externalId: p.referrerExternalId,
});
const input = (p: TenantProject, extra: object = {}) => ({
  projectId: p.projectId,
  programId: p.programId,
  participant: referrer(p),
  ...extra,
});

/** The error code of a refused operation. */
function refusal<A>(operation: Effect.Effect<A, ReferralError, Database>) {
  return Effect.runPromise(
    operation.pipe(
      Effect.match({
        onFailure: (error) => error.code,
        onSuccess: () => "accepted",
      }),
      Effect.provideService(Database, db),
    ),
  );
}
const referrals = (p: TenantProject, extra: object = {}) =>
  accepted(db, widgetReferrals(widget(p), input(p, extra)));
const rewards = (p: TenantProject, extra: object = {}) =>
  accepted(db, widgetRewards(widget(p), input(p, extra)));

/** A signup of a new referee through the referrer's link, with its Reward. */
async function addReferral(p: TenantProject, externalId: string) {
  const actor = widget(p);
  const participant = { kind: "individual" as const, externalId };
  await identifiedClick(db, actor, p, participant, "2024-01-02T12:00:00.000Z");
  await accepted(
    db,
    intakeEvent(actor, {
      projectId: p.projectId,
      type: "signup",
      participant,
      sourceEventId: `signup:${externalId}`,
      occurredAt: "2024-01-02T12:00:00.000Z",
    }),
  );
  await processed(
    db,
    processAttributionBatch(actor, { projectId: p.projectId, now: later() }),
  );
  await processed(
    db,
    processRewardBatch(actor, { projectId: p.projectId, now: later() }),
  );
}

describe("Widget referral and Reward reads", () => {
  it("lists the referrer's referral and Reward, with no referee identity", async () => {
    const p = world.p1;
    const before = await tableChecksums(sql);
    const list = await referrals(p);
    expect(list).toEqual({
      items: [
        {
          id: p.referralId,
          date: "2024-01-02T12:00:00.000Z",
          label: "Referee P.",
          status: "rewarded",
          rewardCount: 1,
        },
      ],
      nextCursor: null,
    });
    const page = await rewards(p);
    expect(page.summary).toEqual({
      referralCount: 1,
      rewardCount: 1,
      earned: [{ currency: "USD", currencyExponent: 2, netAmountMinor: "100" }],
      latestRewardAt: expect.any(String) as string,
    });
    expect(page.items).toEqual([
      {
        id: p.earnedRewardId,
        date: page.summary?.latestRewardAt,
        role: "referrer",
        referralId: p.referralId,
        benefitKind: "credit",
        money: {
          amountMinor: "100",
          netAmountMinor: "100",
          currency: "USD",
          currencyExponent: 2,
        },
        discount: null,
        custom: null,
        status: "pending",
      },
    ]);
    // No referee ID, external ID, email, or name beyond the short label.
    const body = JSON.stringify([list, page]);
    for (const secret of [
      p.refereeParticipantId,
      p.refereeExternalId,
      "Referee P1",
    ])
      expect(body).not.toContain(secret);
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("shows the referee only its own Rewards, and an unknown participant nothing", async () => {
    const p = world.p1;
    const asReferee = {
      participant: { kind: "individual", externalId: p.refereeExternalId },
    };
    expect(await referrals(p, asReferee)).toEqual({
      items: [],
      nextCursor: null,
    });
    expect((await rewards(p, asReferee)).items).toEqual([]);
    // The same external ID as a group is another participant.
    const before = await tableChecksums(sql);
    const asGroup = {
      participant: { kind: "group", externalId: p.referrerExternalId },
    };
    expect(await referrals(p, asGroup)).toEqual({
      items: [],
      nextCursor: null,
    });
    expect(await rewards(p, asGroup)).toEqual({
      summary: {
        referralCount: 0,
        rewardCount: 0,
        earned: [],
        latestRewardAt: null,
      },
      items: [],
      nextCursor: null,
    });
    expect(await tableChecksums(sql)).toEqual(before);
  });

  it("refuses a Program of another Project and a Program that is not referral", async () => {
    expect(
      await refusal(
        widgetRewards(
          widget(world.p1),
          input(world.p1, { programId: world.p2.programId }),
        ),
      ),
    ).toBe("not_found");
    // The external ID of P2's referrer names P2's participant only.
    const p2 = await referrals(world.p2);
    expect(p2.items.map((row) => row.id)).toEqual([world.p2.referralId]);
    // The Widget shows only a referral Program.
    const loyalty = await createLoyaltyProgram(db, world.p3.projectId, [
      world.p3.referrerParticipantId,
    ]);
    expect(
      await refusal(
        widgetReferrals(
          widget(world.p3),
          input(world.p3, { programId: loyalty }),
        ),
      ),
    ).toBe("not_found");
  });

  it("hides the referee's name when the Program turns names off", async () => {
    const p = world.p2;
    await db
      .update(schema.program)
      .set({
        config: raw`jsonb_set(coalesce(${schema.program.config}, '{}'::jsonb), '{widgetConfig}', ${JSON.stringify({ ...defaultWidgetConfig, showRefereeNames: false })}::jsonb)`,
      })
      .where(eq(schema.program.id, p.programId));
    expect((await referrals(p)).items[0]?.label).toBeNull();
  });

  it("cancels a voided Reward and its referral", async () => {
    const p = world.p3;
    await accepted(
      db,
      voidReward(widget(p), {
        projectId: p.projectId,
        rewardId: p.earnedRewardId,
        operationKey: "widget-void",
        reasonCode: "other",
        reason: "Test void",
      }),
    );
    const page = await rewards(p);
    expect(page.items[0]).toMatchObject({
      id: p.earnedRewardId,
      status: "cancelled",
    });
    expect(JSON.stringify(page)).not.toContain("Test void");
    expect(page.summary).toMatchObject({
      rewardCount: 0,
      earned: [],
      latestRewardAt: null,
    });
    expect((await referrals(p)).items[0]).toMatchObject({
      status: "cancelled",
      rewardCount: 0,
    });
  });

  it("pages both lists newest first and refuses a foreign cursor", async () => {
    const p = world.p2;
    await addReferral(p, "page-referee-a");
    await addReferral(p, "page-referee-b");
    const first = await referrals(p, { limit: 1 });
    const second = await referrals(p, { limit: 1, cursor: first.nextCursor });
    const third = await referrals(p, { limit: 1, cursor: second.nextCursor });
    expect(
      new Set([first, second, third].flatMap((page) => page.items)).size,
    ).toBe(3);
    expect(third.nextCursor).toBeNull();
    const rewardPages = [await rewards(p, { limit: 2 })];
    expect(rewardPages[0]?.summary?.rewardCount).toBe(3);
    const next = await rewards(p, {
      limit: 2,
      cursor: rewardPages[0]?.nextCursor,
    });
    expect(next.summary).toBeNull();
    expect(next.items).toHaveLength(1);
    expect(next.nextCursor).toBeNull();
    // A cursor of another list, Project, or participant is not valid.
    expect(
      await refusal(
        widgetRewards(widget(p), input(p, { cursor: first.nextCursor })),
      ),
    ).toBe("invalid");
    expect(
      await refusal(
        widgetReferrals(
          widget(world.p1),
          input(world.p1, { cursor: first.nextCursor }),
        ),
      ),
    ).toBe("invalid");
    expect(
      await refusal(widgetReferrals(widget(p), input(p, { cursor: "x" }))),
    ).toBe("invalid");
  });
});

describe("Widget init offer and history", () => {
  it("gives the offer in force and the newest Reward", async () => {
    const p = world.p1;
    const init = await accepted(db, initializeWidget(widget(p), input(p)));
    expect(init).toMatchObject({
      status: "enrolled",
      latestRewardAt: (await rewards(p)).summary?.latestRewardAt,
    });
    if (init.status !== "enrolled") throw new Error("Not enrolled.");
    expect(init.offer.referee).toEqual([]);
    expect(init.offer.referrer.map((offer) => offer.eventType).sort()).toEqual([
      "purchase",
      "signup",
    ]);
    expect(init.offer.referrer[0]).toMatchObject({
      benefitKind: "credit",
      fixedAmountMinor: "100",
    });
  });

  it("reads referee terms, and hides a disabled or future version", async () => {
    const p = world.p1;
    const rule = (
      id: string,
      eventType: string,
      enabled: boolean,
      effectiveAt: Date,
    ) =>
      db.transaction(async (tx) => {
        await tx.insert(schema.benefitRule).values({
          id,
          projectId: p.projectId,
          programId: p.programId,
          eventType,
          beneficiaryRole: "referee",
          purpose: "primary",
          name: id,
          initialEffectiveAt: effectiveAt,
        });
        await tx.insert(schema.rewardTermsVersion).values({
          projectId: p.projectId,
          programId: p.programId,
          ruleId: id,
          beneficiaryRole: "referee",
          benefitKind: "credit",
          version: 1,
          publishedAt: effectiveAt,
          effectiveAt,
          enabled,
          calculation: "fixed",
          fixedAmountMinor: 2000n,
          currency: "USD",
          currencyExponent: 2,
          durationMode: "once",
          author: "system:seed",
          changeNote: "Referee terms",
        });
      });
    await rule(`${p.key}-referee-on`, "purchase", true, tenantWorldStart);
    await rule(`${p.key}-referee-off`, "signup", false, tenantWorldStart);
    await rule(`${p.key}-referee-future`, "custom_trial", true, later());
    const init = await accepted(db, initializeWidget(widget(p), input(p)));
    if (init.status !== "enrolled") throw new Error("Not enrolled.");
    expect(init.offer.referee).toEqual([
      expect.objectContaining({
        fixedAmountMinor: "2000",
        eventType: "purchase",
      }),
    ]);
  });

  it("shows the referee its discount", async () => {
    const p = world.p2;
    const ruleId = `${p.key}-referee-welcome`;
    await db.transaction(async (tx) => {
      await tx.insert(schema.benefitRule).values({
        id: ruleId,
        projectId: p.projectId,
        programId: p.programId,
        eventType: "custom_welcome",
        beneficiaryRole: "referee",
        purpose: "primary",
        name: "Welcome discount",
        initialEffectiveAt: tenantWorldStart,
      });
      await tx.insert(schema.rewardTermsVersion).values({
        projectId: p.projectId,
        programId: p.programId,
        ruleId,
        beneficiaryRole: "referee",
        benefitKind: "discount",
        version: 1,
        publishedAt: tenantWorldStart,
        effectiveAt: tenantWorldStart,
        enabled: true,
        calculation: "percentage_discount",
        rateBps: 1500,
        durationMode: "once",
        author: "system:seed",
        changeNote: "Welcome discount",
      });
    });
    const friend = {
      kind: "individual" as const,
      externalId: "welcome-friend",
    };
    await addReferral(p, friend.externalId);
    await accepted(
      db,
      intakeEvent(widget(p), {
        projectId: p.projectId,
        type: "custom_welcome",
        participant: friend,
        sourceEventId: "welcome:friend",
        occurredAt: "2024-01-02T12:00:01.000Z",
      }),
    );
    await processed(
      db,
      processAttributionBatch(widget(p), {
        projectId: p.projectId,
        now: later(),
      }),
    );
    await processed(
      db,
      processRewardBatch(widget(p), { projectId: p.projectId, now: later() }),
    );
    const [reward] = await db
      .select({ id: schema.earnedReward.id })
      .from(schema.earnedReward)
      .where(
        and(
          eq(schema.earnedReward.projectId, p.projectId),
          eq(schema.earnedReward.ruleId, ruleId),
        ),
      );
    if (!reward) throw new Error("No welcome discount.");
    const asFriend = { participant: friend };
    const discountOf = async () =>
      (await rewards(p, asFriend)).items.find((item) => item.id === reward.id)
        ?.discount;
    expect(await discountOf()).toEqual({ rateBps: 1500 });
  });

  it("keeps the Rewards of a participant whose enrollment ended", async () => {
    const p = world.p1;
    await db
      .update(schema.programEnrollment)
      .set({ endsAt: raw`now()` })
      .where(
        and(
          eq(schema.programEnrollment.projectId, p.projectId),
          eq(schema.programEnrollment.id, p.enrollmentId),
        ),
      );
    const init = await accepted(db, initializeWidget(widget(p), input(p)));
    expect(init).toMatchObject({
      status: "not_enrolled",
      history: {
        programId: p.programId,
        showBranding: true,
        latestRewardAt: expect.any(String) as string,
      },
    });
    // The reads still work without an open enrollment.
    expect((await rewards(p)).items).toHaveLength(1);
    // A participant without any enrollment is enrolled at its first init,
    // with no Reward yet.
    const stranger = await accepted(
      db,
      initializeWidget(
        widget(p),
        input(p, {
          participant: { kind: "individual", externalId: "stranger" },
        }),
      ),
    );
    expect(stranger).toMatchObject({
      status: "enrolled",
      programId: p.programId,
      latestRewardAt: null,
    });
  });
});
