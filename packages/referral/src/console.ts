import { schema, type DBType } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { consoleContracts } from "@refref/api-contracts/apps/v1";
import { participantKindSchema } from "@refref/api-contracts/v1";
import {
  and,
  asc,
  count,
  desc,
  eq,
  exists,
  getTableColumns,
  ilike,
  inArray,
  isNull,
  or,
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { rewardLedger } from "./ledger.js";
import { withReferralVoids } from "./referral-void.js";
import {
  fail,
  operation,
  workspaceOperation,
  type Principal,
  type Transaction,
} from "./service.js";

/*
 * The Console operations that had Console-only queries, and the Console reads
 * of the `rewardLedger` projection. Each service takes the
 * principal and the request of its Console contract, with the `projectId` of
 * the Project that the request names. `operation` finds that Project in the
 * principal's Workspace, and each query is scoped to it. The Console
 * adapters check the Workspace role before they call a service.
 */

/** The Project that the request names, added to each Console request. */
const projectScope = { projectId: referralIdentifierSchema };
const projectOnly =
  consoleContracts["project.get"].request.safeExtend(projectScope);
const byId =
  consoleContracts["program.getById"].request.safeExtend(projectScope);
const projectUpdate =
  consoleContracts["project.update"].request.safeExtend(projectScope);
const qualifyingUpdate =
  consoleContracts["project.updateQualifyingEventTypes"].request.safeExtend(
    projectScope,
  );
const mobileAppUpdate =
  consoleContracts["project.updateMobileApp"].request.safeExtend(projectScope);
const byProgram =
  consoleContracts["benefitRules.getByProgram"].request.safeExtend(
    projectScope,
  );
const byRule =
  consoleContracts["benefitRules.terms"].request.safeExtend(projectScope);
const searchQuery =
  consoleContracts["search.global"].request.safeExtend(projectScope);
const programSummary =
  consoleContracts["analytics.summary"].request.safeExtend(projectScope);
/**
 * A page of 50 records. A query string sends `offset` as a string, and its
 * Console contract decodes it; the service gets the number.
 */
const page = z.strictObject({
  ...projectScope,
  offset: z.int().min(0).default(0),
});
const pageSize = 50;
/** The newest records of a Project without paging. */
const newestLimit = 100;
/** A page of Purchases, reward evaluations, or reward adjustments. */
const factPageSize = 100;
/** The participants of purchase totals; the Console contract decodes the list. */
const purchaseTotalsInput = z.strictObject({
  ...projectScope,
  participantIds: z.array(referralIdentifierSchema).min(1).max(100),
});

const sandbox = alias(schema.project, "sandbox");

/**
 * A Workspace's Live Projects, oldest first, then by ID. Each row has
 * its Sandbox Project; a Sandbox is never a separate row.
 */
function projectPairs(db: Pick<DBType, "select">, workspaceId: string) {
  return db
    .select({
      ...getTableColumns(schema.project),
      sandbox: { id: sandbox.id, slug: sandbox.slug },
    })
    .from(schema.project)
    .innerJoin(sandbox, eq(sandbox.liveProjectId, schema.project.id))
    .where(
      and(
        eq(schema.project.workspaceId, workspaceId),
        eq(schema.project.environment, "live"),
      ),
    )
    .orderBy(asc(schema.project.createdAt), asc(schema.project.id));
}

/**
 * The default Project: the first Live Project in list order. Only
 * the Console root opens it; no operation falls back to it.
 */
export async function defaultProject(
  db: Pick<DBType, "select">,
  workspaceId: string,
) {
  const [first] = await projectPairs(db, workspaceId).limit(1);
  return first;
}

/**
 * The Project with this ID, only when it belongs to the Workspace. The Console
 * guard finds the Project of a route with it. An unknown ID and an ID of
 * another Workspace both find nothing.
 */
export function workspaceProject(
  db: Pick<DBType, "query">,
  workspaceId: string,
  projectId: string,
) {
  return db.query.project.findFirst({
    where: and(
      eq(schema.project.workspaceId, workspaceId),
      eq(schema.project.id, projectId),
    ),
  });
}

/**
 * `listProjects` and `getProject` show both Projects of a pair. Only a Console
 * user reaches both. An API key reaches only the Projects of
 * its environment, so it and a system principal get `not_found`.
 */
function pairReader(principal: Principal) {
  if (principal.kind !== "user") fail("not_found", "Project not found.");
}

/** `project.getAll`: the principal's Live Projects with their Sandbox, in `defaultProject` order. */
export function listProjects(principal: Principal, input: unknown) {
  return workspaceOperation(
    consoleContracts["project.getAll"].request,
    principal,
    input,
    (tx) => {
      pairReader(principal);
      return projectPairs(tx, principal.workspaceId);
    },
  );
}

/**
 * The ID of the other Project of a pair: a Live Project's Sandbox, or a
 * Sandbox's Live Project. The database requires both.
 */
async function counterpartId(
  tx: Transaction,
  project: typeof schema.project.$inferSelect,
) {
  const [counterpart] = await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(
      and(
        eq(schema.project.workspaceId, project.workspaceId),
        project.liveProjectId === null
          ? eq(schema.project.liveProjectId, project.id)
          : eq(schema.project.id, project.liveProjectId),
      ),
    );
  if (!counterpart) throw new Error("A Project pair is incomplete.");
  return counterpart.id;
}

/** `project.get`: the Project, Live or Sandbox, with the slug of the other Project of its pair. */
export function getProject(principal: Principal, input: unknown) {
  return operation(projectOnly, principal, input, async (tx, body) => {
    pairReader(principal);
    const [project] = await tx
      .select()
      .from(schema.project)
      .where(eq(schema.project.id, body.projectId));
    if (!project) fail("not_found", "Project not found.");
    return { ...project, counterpartId: await counterpartId(tx, project) };
  });
}

/**
 * `project.update`: the Project's name, URL, or brand. The two Projects of a
 * pair share one name and brand, so a change applies to both in this
 * transaction; each keeps its own URL. It is open to every member of the
 * Workspace.
 */
export function updateProject(principal: Principal, input: unknown) {
  return operation(
    projectUpdate,
    principal,
    input,
    async (tx, { projectId, ...fields }) => {
      if (Object.keys(fields).length === 0)
        fail("invalid", "Give at least one field to change.");
      const { name, url, logo, logoDark, icon, brandColor } = fields;
      const updatedAt = new Date();
      const [project] = await tx
        .update(schema.project)
        .set({ name, url, logo, logoDark, icon, brandColor, updatedAt })
        .where(eq(schema.project.id, projectId))
        .returning();
      if (!project) fail("not_found", "Project not found.");
      // The pair shares its name and brand; each keeps its
      // own URL.
      const shared = { name, logo, logoDark, icon, brandColor };
      if (Object.values(shared).some((value) => value !== undefined))
        await tx
          .update(schema.project)
          .set({ ...shared, updatedAt })
          .where(eq(schema.project.id, await counterpartId(tx, project)));
      return project;
    },
  );
}

/**
 * `project.updateMobileApp`: the Project's app and whether the landing script
 * sends a phone on a referral arrival to its store. Each
 * Project keeps its own, so a Sandbox can name a test build.
 */
export function updateProjectMobileApp(principal: Principal, input: unknown) {
  return operation(
    mobileAppUpdate,
    principal,
    input,
    async (tx, { projectId, ...app }) => {
      const [project] = await tx
        .update(schema.project)
        .set({ ...app, updatedAt: new Date() })
        .where(eq(schema.project.id, projectId))
        .returning();
      if (!project) fail("not_found", "Project not found.");
      return project;
    },
  );
}

/**
 * `project.updateQualifyingEventTypes`: the event types whose first fact with
 * an eligible touch creates a referral. Intake stores whether
 * each fact qualifies, so a fact that arrives after the change uses the new
 * list, and a fact that arrived before keeps the list of its arrival.
 */
export function updateQualifyingEventTypes(
  principal: Principal,
  input: unknown,
) {
  return operation(
    qualifyingUpdate,
    principal,
    input,
    async (tx, { projectId, qualifyingEventTypes }) => {
      const [project] = await tx
        .update(schema.project)
        .set({ qualifyingEventTypes, updatedAt: new Date() })
        .where(eq(schema.project.id, projectId))
        .returning();
      if (!project) fail("not_found", "Project not found.");
      return project;
    },
  );
}

/** `projectSecrets.get`: the Project's client ID and client secret. */
export function getProjectSecrets(principal: Principal, input: unknown) {
  return operation(projectOnly, principal, input, async (tx, body) => {
    const [secrets] = await tx
      .select({
        clientId: schema.projectSecrets.clientId,
        clientSecret: schema.projectSecrets.clientSecret,
      })
      .from(schema.projectSecrets)
      .where(eq(schema.projectSecrets.projectId, body.projectId))
      .limit(1);
    if (!secrets) fail("not_found", "No secrets found for this project");
    return secrets;
  });
}

/** `program.getById`. */
export function getProgram(principal: Principal, input: unknown) {
  return operation(byId, principal, input, async (tx, body) => {
    const [program] = await tx
      .select()
      .from(schema.program)
      .where(
        and(
          eq(schema.program.projectId, body.projectId),
          eq(schema.program.id, body.id),
        ),
      );
    if (!program) fail("not_found", "Program not found.");
    return program;
  });
}

/** `program.getAll`: the Programs, oldest first, with their enrollment and referral counts. */
export function listPrograms(principal: Principal, input: unknown) {
  return operation(projectOnly, principal, input, async (tx, body) => {
    const [programs, enrollmentCounts, referralCounts] = await Promise.all([
      tx
        .select()
        .from(schema.program)
        .where(eq(schema.program.projectId, body.projectId))
        .orderBy(asc(schema.program.createdAt)),
      tx
        .select({
          programId: schema.programEnrollment.programId,
          count: count(),
        })
        .from(schema.programEnrollment)
        .where(eq(schema.programEnrollment.projectId, body.projectId))
        .groupBy(schema.programEnrollment.programId),
      tx
        .select({
          programId: schema.referral.programId,
          count: count(),
        })
        .from(schema.referral)
        .where(eq(schema.referral.projectId, body.projectId))
        .groupBy(schema.referral.programId),
    ]);
    const enrollments = new Map(
      enrollmentCounts.map((row) => [row.programId, row.count]),
    );
    const referrals = new Map(
      referralCounts.map((row) => [row.programId, row.count]),
    );
    return programs.map((program) => ({
      ...program,
      enrollmentCount: enrollments.get(program.id) ?? 0,
      referralCount: referrals.get(program.id) ?? 0,
    }));
  });
}

/** A page request of `participants.getAll`, with an optional kind filter. */
const participantPage = page.extend({ kind: participantKindSchema.optional() });

/** The participant of the outer query has an enrollment, open or ended. */
const enrolled = (tx: Transaction) =>
  exists(
    tx
      .select({ id: schema.programEnrollment.id })
      .from(schema.programEnrollment)
      .where(
        and(
          eq(schema.programEnrollment.projectId, schema.participant.projectId),
          eq(schema.programEnrollment.participantId, schema.participant.id),
        ),
      ),
  );

/** A referral names the participant of the outer query as the referee. */
const referred = (tx: Transaction) =>
  exists(
    tx
      .select({ id: schema.referral.id })
      .from(schema.referral)
      .where(
        and(
          eq(schema.referral.projectId, schema.participant.projectId),
          eq(schema.referral.refereeParticipantId, schema.participant.id),
        ),
      ),
  );

/**
 * `participants.getAll`: a page of participants, of all kinds or of one kind,
 * newest first, then by ID.
 * `isReferrer` marks a participant with an enrollment, open or ended;
 * `isReferee` marks a participant that a referral names as the referee.
 */
export function listParticipants(principal: Principal, input: unknown) {
  return operation(participantPage, principal, input, (tx, body) =>
    tx
      .select({
        ...getTableColumns(schema.participant),
        isReferrer: enrolled(tx).mapWith(Boolean),
        isReferee: referred(tx).mapWith(Boolean),
      })
      .from(schema.participant)
      .where(
        and(
          eq(schema.participant.projectId, body.projectId),
          body.kind ? eq(schema.participant.kind, body.kind) : undefined,
        ),
      )
      .orderBy(desc(schema.participant.createdAt), schema.participant.id)
      .limit(pageSize)
      .offset(body.offset),
  );
}

/**
 * `participants.getById`: the participant with its enrollments, newest
 * first, its referral codes and their links, the referral that names it as
 * the referee, the 100 newest referrals that name it as the referrer, and the
 * 100 newest Events whose participant it is.
 */
export function getParticipant(principal: Principal, input: unknown) {
  return operation(byId, principal, input, async (tx, body) => {
    const [
      [participant],
      enrollments,
      refCodes,
      links,
      referredBy,
      referrals,
      events,
    ] = await Promise.all([
      tx
        .select()
        .from(schema.participant)
        .where(
          and(
            eq(schema.participant.projectId, body.projectId),
            eq(schema.participant.id, body.id),
          ),
        ),
      tx
        .select()
        .from(schema.programEnrollment)
        .where(
          and(
            eq(schema.programEnrollment.projectId, body.projectId),
            eq(schema.programEnrollment.participantId, body.id),
          ),
        )
        .orderBy(desc(schema.programEnrollment.startsAt)),
      tx
        .select()
        .from(schema.referralCode)
        .where(
          and(
            eq(schema.referralCode.projectId, body.projectId),
            eq(schema.referralCode.participantId, body.id),
          ),
        )
        .orderBy(schema.referralCode.createdAt, schema.referralCode.id),
      tx
        .select({ link: schema.referralLink })
        .from(schema.referralLink)
        .innerJoin(
          schema.referralCode,
          and(
            eq(schema.referralCode.id, schema.referralLink.refCodeId),
            eq(schema.referralCode.projectId, body.projectId),
          ),
        )
        .where(
          and(
            eq(schema.referralLink.projectId, body.projectId),
            eq(schema.referralCode.participantId, body.id),
          ),
        ),
      tx
        .select()
        .from(schema.referral)
        .where(
          and(
            eq(schema.referral.projectId, body.projectId),
            eq(schema.referral.refereeParticipantId, body.id),
          ),
        ),
      tx
        .select()
        .from(schema.referral)
        .where(
          and(
            eq(schema.referral.projectId, body.projectId),
            eq(schema.referral.referrerParticipantId, body.id),
          ),
        )
        .orderBy(desc(schema.referral.createdAt), schema.referral.id)
        .limit(newestLimit),
      tx
        .select()
        .from(schema.event)
        .where(
          and(
            eq(schema.event.projectId, body.projectId),
            eq(schema.event.participantId, body.id),
          ),
        )
        .orderBy(desc(schema.event.createdAt), schema.event.id)
        .limit(newestLimit),
    ]);
    if (!participant) fail("not_found", "Participant not found.");
    return {
      participant,
      enrollments,
      refCodes,
      links: links.map((row) => row.link),
      // referral_referee_unique allows one referral for each referee.
      ...(await withReferralVoids(tx, body.projectId, [
        ...referredBy,
        ...referrals,
      ]).then((rows) => ({
        referredBy: rows.slice(0, referredBy.length)[0] ?? null,
        referrals: rows.slice(referredBy.length),
      }))),
      events,
    };
  });
}

/**
 * `referrers.getAll`: a page of the participants that have an enrollment,
 * open or ended, newest first, then by ID.
 */
export function listReferrers(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.participant)
      .where(
        and(eq(schema.participant.projectId, body.projectId), enrolled(tx)),
      )
      .orderBy(desc(schema.participant.createdAt), schema.participant.id)
      .limit(pageSize)
      .offset(body.offset),
  );
}

/** `referrals.getAll`: a page of referrals, newest first, then by ID. */
export function listReferrals(principal: Principal, input: unknown) {
  return operation(page, principal, input, async (tx, body) =>
    withReferralVoids(
      tx,
      body.projectId,
      await tx
        .select()
        .from(schema.referral)
        .where(eq(schema.referral.projectId, body.projectId))
        .orderBy(desc(schema.referral.createdAt), schema.referral.id)
        .limit(pageSize)
        .offset(body.offset),
    ),
  );
}

/** `referrals.getById`. */
export function getReferral(principal: Principal, input: unknown) {
  return operation(byId, principal, input, async (tx, body) => {
    const [referral] = await tx
      .select()
      .from(schema.referral)
      .where(
        and(
          eq(schema.referral.projectId, body.projectId),
          eq(schema.referral.id, body.id),
        ),
      );
    if (!referral) fail("not_found", "Referral not found.");
    const [withVoid] = await withReferralVoids(tx, body.projectId, [referral]);
    if (!withVoid) throw new Error("The referral read returned no row.");
    return withVoid;
  });
}

/** `events.getAll`: a page of Events, newest first, then by ID. */
export function listEvents(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.event)
      .where(eq(schema.event.projectId, body.projectId))
      .orderBy(desc(schema.event.createdAt), schema.event.id)
      .limit(pageSize)
      .offset(body.offset),
  );
}

/** `events.getById`. */
export function getEvent(principal: Principal, input: unknown) {
  return operation(byId, principal, input, async (tx, body) => {
    const [event] = await tx
      .select()
      .from(schema.event)
      .where(
        and(
          eq(schema.event.projectId, body.projectId),
          eq(schema.event.id, body.id),
        ),
      );
    if (!event) fail("not_found", "Event not found.");
    return event;
  });
}

/** `events.purchases`: a page of 100 Purchases, newest first, then by ID. */
export function listPurchases(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.purchase)
      .where(eq(schema.purchase.projectId, body.projectId))
      .orderBy(desc(schema.purchase.createdAt), schema.purchase.id)
      .limit(factPageSize)
      .offset(body.offset),
  );
}

/**
 * `events.purchaseTotals`: for each named participant of the Project, the
 * totals of all its purchases, and of all purchases of the referees of its
 * referrals as the referrer. Money adds up only within a currency.
 */
export function listPurchaseTotals(principal: Principal, input: unknown) {
  return operation(purchaseTotalsInput, principal, input, async (tx, body) => {
    const ids = body.participantIds;
    const p = schema.purchase;
    const r = schema.referral;
    const sum = sql<string>`sum(${p.paidAmountMinor})::text`;
    const purchases = sql<number>`count(${p.id})`.mapWith(Number);
    const [participants, own, referred, referrals] = await Promise.all([
      tx
        .select({ id: schema.participant.id })
        .from(schema.participant)
        .where(
          and(
            eq(schema.participant.projectId, body.projectId),
            inArray(schema.participant.id, ids),
          ),
        ),
      tx
        .select({
          participantId: p.participantId,
          currency: p.currency,
          currencyExponent: p.currencyExponent,
          purchases,
          sum,
        })
        .from(p)
        .where(
          and(eq(p.projectId, body.projectId), inArray(p.participantId, ids)),
        )
        .groupBy(p.participantId, p.currency, p.currencyExponent)
        .orderBy(p.currency),
      tx
        .select({
          participantId: r.referrerParticipantId,
          currency: p.currency,
          currencyExponent: p.currencyExponent,
          purchases,
          sum,
        })
        .from(r)
        .innerJoin(
          p,
          and(
            eq(p.projectId, r.projectId),
            eq(p.participantId, r.refereeParticipantId),
          ),
        )
        .where(
          and(
            eq(r.projectId, body.projectId),
            inArray(r.referrerParticipantId, ids),
          ),
        )
        .groupBy(r.referrerParticipantId, p.currency, p.currencyExponent)
        .orderBy(p.currency),
      tx
        .select({
          participantId: r.referrerParticipantId,
          referrals: count(),
          paid: sql<number>`count(*) FILTER (WHERE ${exists(
            tx
              .select({ id: p.id })
              .from(p)
              .where(
                and(
                  eq(p.projectId, r.projectId),
                  eq(p.participantId, r.refereeParticipantId),
                ),
              ),
          )})`.mapWith(Number),
        })
        .from(r)
        .where(
          and(
            eq(r.projectId, body.projectId),
            inArray(r.referrerParticipantId, ids),
          ),
        )
        .groupBy(r.referrerParticipantId),
    ]);
    const known = new Set(participants.map((row) => row.id));
    const byParticipant = <Row extends { participantId: string }>(
      rows: Row[],
    ) => {
      const groups = new Map<string, Row[]>();
      for (const row of rows)
        groups.set(row.participantId, [
          ...(groups.get(row.participantId) ?? []),
          row,
        ]);
      return groups;
    };
    const ownBy = byParticipant(own);
    const referredBy = byParticipant(referred);
    const referralsBy = new Map(
      referrals.map((row) => [row.participantId, row]),
    );
    const totalsOf = (rows: typeof own = []) => ({
      count: rows.reduce((sum, row) => sum + row.purchases, 0),
      money: rows.map((row) => ({
        currency: row.currency,
        currencyExponent: row.currencyExponent,
        amountMinor: BigInt(row.sum),
      })),
    });
    return [...new Set(ids)]
      .filter((id) => known.has(id))
      .map((id) => {
        const mine = totalsOf(ownBy.get(id));
        const theirs = totalsOf(referredBy.get(id));
        const made = referralsBy.get(id);
        return {
          participantId: id,
          purchaseCount: mine.count,
          paid: mine.money,
          referralCount: made?.referrals ?? 0,
          paidReferralCount: made?.paid ?? 0,
          referredPurchaseCount: theirs.count,
          referredPaid: theirs.money,
        };
      });
  });
}

/** `rewards.evaluations`: a page of 100 reward evaluations, newest first. */
export function listRewardEvaluations(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.rewardEvaluation)
      .where(eq(schema.rewardEvaluation.projectId, body.projectId))
      .orderBy(
        desc(schema.rewardEvaluation.createdAt),
        schema.rewardEvaluation.id,
      )
      .limit(factPageSize)
      .offset(body.offset),
  );
}

/** `rewards.adjustments`: a page of 100 reward adjustments, newest first. */
export function listRewardAdjustments(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.rewardAdjustment)
      .where(eq(schema.rewardAdjustment.projectId, body.projectId))
      .orderBy(
        desc(schema.rewardAdjustment.createdAt),
        schema.rewardAdjustment.id,
      )
      .limit(factPageSize)
      .offset(body.offset),
  );
}

/**
 * The custom rewards of a Program by unit, with the unit's
 * current names. Units never add up with each other; a voided Reward counts
 * only in `voidedQuantity`.
 */
function customTotals(tx: Transaction, projectId: string, programId: string) {
  const reward = rewardLedger(
    tx,
    projectId,
    and(
      eq(schema.earnedReward.programId, programId),
      eq(schema.earnedReward.benefitKind, "custom"),
    ),
  ).as("reward");
  const unit = schema.customUnit;
  const quantity = sql`(${reward.typedBenefitSnapshot}->>'quantity')::bigint`;
  const voided = sql`${reward.fulfillmentStatus} IN ('cancelled', 'revocation_pending', 'revoked')`;
  const total = (filter: SQL) =>
    sql<number>`coalesce(sum(${quantity}) FILTER (WHERE ${filter}), 0)`.mapWith(
      Number,
    );
  return tx
    .select({
      customUnitId: unit.id,
      unitKey: unit.key,
      name: unit.name,
      namePlural: unit.namePlural,
      rewardCount: sql<number>`count(*) FILTER (WHERE NOT ${voided})`.mapWith(
        Number,
      ),
      earnedQuantity: total(sql`NOT ${voided}`),
      fulfilledQuantity: total(sql`${reward.fulfillmentStatus} = 'fulfilled'`),
      pendingQuantity: total(sql`${reward.fulfillmentStatus} = 'pending'`),
      voidedQuantity: total(voided),
    })
    .from(reward)
    .innerJoin(
      unit,
      and(
        eq(unit.projectId, projectId),
        eq(unit.id, sql`${reward.typedBenefitSnapshot}->>'customUnitId'`),
      ),
    )
    .groupBy(unit.id)
    .orderBy(asc(unit.createdAt), asc(unit.id));
}

/** `rewards.getAll`: a page of `rewardLedger` rows, newest first, then by ID. */
export function listRewards(principal: Principal, input: unknown) {
  return operation(page, principal, input, (tx, body) =>
    rewardLedger(tx, body.projectId)
      .orderBy(desc(schema.earnedReward.createdAt), schema.earnedReward.id)
      .limit(pageSize)
      .offset(body.offset),
  );
}

/** `rewards.getById`: one `rewardLedger` row. */
export function getReward(principal: Principal, input: unknown) {
  return operation(byId, principal, input, async (tx, body) => {
    const [reward] = await rewardLedger(
      tx,
      body.projectId,
      eq(schema.earnedReward.id, body.id),
    );
    if (!reward) fail("not_found", "Reward not found.");
    return reward;
  });
}

/** `benefitRules.getByProgram`: the Program's benefit rules, oldest first. */
export function listBenefitRules(principal: Principal, input: unknown) {
  return operation(byProgram, principal, input, (tx, body) =>
    tx
      .select()
      .from(schema.benefitRule)
      .where(
        and(
          eq(schema.benefitRule.projectId, body.projectId),
          eq(schema.benefitRule.programId, body.programId),
        ),
      )
      .orderBy(schema.benefitRule.createdAt),
  );
}

/**
 * `benefitRules.terms`: the terms versions of a benefit rule, newest first.
 */
export function listRewardTerms(principal: Principal, input: unknown) {
  return operation(byRule, principal, input, async (tx, body) => {
    const terms = schema.rewardTermsVersion;
    const unit = schema.customUnit;
    // A custom reward names its unit, with the unit's current names,
    // so a client needs no second read to show it.
    const rows = await tx
      .select({
        terms,
        unit: { key: unit.key, name: unit.name, namePlural: unit.namePlural },
      })
      .from(terms)
      .leftJoin(
        unit,
        and(
          eq(unit.projectId, terms.projectId),
          eq(unit.id, terms.customUnitId),
        ),
      )
      .where(
        and(eq(terms.projectId, body.projectId), eq(terms.ruleId, body.ruleId)),
      )
      .orderBy(desc(terms.version));
    return rows.map((row) => ({ ...row.terms, unit: row.unit }));
  });
}

/**
 * `search.global`: up to 5 participants whose ID, external ID, name, or email
 * contains the query, and up to 5 Programs whose name contains it. A blank
 * query matches nothing. The Console matches its own settings pages.
 */
export function searchProject(principal: Principal, input: unknown) {
  return operation(
    searchQuery,
    principal,
    input,
    async (tx, { projectId, query }) => {
      if (query.trim().length === 0) return { participants: [], programs: [] };
      const pattern = `%${query}%`;
      const { participant, program } = schema;
      const [participants, programs] = await Promise.all([
        tx
          .select({
            id: participant.id,
            kind: participant.kind,
            externalId: participant.externalId,
            name: participant.name,
            email: participant.email,
          })
          .from(participant)
          .where(
            and(
              eq(participant.projectId, projectId),
              or(
                ilike(participant.id, pattern),
                ilike(participant.externalId, pattern),
                ilike(participant.name, pattern),
                ilike(participant.email, pattern),
              ),
            ),
          )
          .limit(5),
        tx
          .select({ id: program.id, name: program.name })
          .from(program)
          .where(
            and(eq(program.projectId, projectId), ilike(program.name, pattern)),
          )
          .limit(5),
      ]);
      return { participants, programs };
    },
  );
}

/**
 * `analytics.summary`: the Program's enrollments, referrals, and earned
 * Rewards. A voided referral or Reward is not counted.
 */
export function getProgramSummary(principal: Principal, input: unknown) {
  return operation(
    programSummary,
    principal,
    input,
    async (tx, { projectId, programId }) => {
      const [program] = await tx
        .select({ id: schema.program.id })
        .from(schema.program)
        .where(
          and(
            eq(schema.program.projectId, projectId),
            eq(schema.program.id, programId),
          ),
        );
      if (!program) fail("not_found", "Program not found.");
      const [[enrollments], [referrals], [rewards], units] = await Promise.all([
        tx
          .select({ count: count() })
          .from(schema.programEnrollment)
          .where(
            and(
              eq(schema.programEnrollment.projectId, projectId),
              eq(schema.programEnrollment.programId, programId),
            ),
          ),
        tx
          .select({ count: count() })
          .from(schema.referral)
          .leftJoin(
            schema.referralVoid,
            and(
              eq(schema.referralVoid.projectId, schema.referral.projectId),
              eq(schema.referralVoid.referralId, schema.referral.id),
            ),
          )
          .where(
            and(
              eq(schema.referral.projectId, projectId),
              eq(schema.referral.programId, programId),
              isNull(schema.referralVoid.id),
            ),
          ),
        tx
          .select({ count: count() })
          .from(
            rewardLedger(
              tx,
              projectId,
              and(
                eq(schema.earnedReward.programId, programId),
                isNull(schema.rewardVoid.id),
              ),
            ).as("reward"),
          ),
        customTotals(tx, projectId, programId),
      ]);
      return {
        enrollments: enrollments?.count ?? 0,
        referrals: referrals?.count ?? 0,
        earnedRewards: rewards?.count ?? 0,
        customTotals: units,
      };
    },
  );
}
