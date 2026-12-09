import { schema } from "@refref/coredb";
import {
  isBuiltInEventType,
  participantSignupEventId,
  purchaseSourceEventId,
} from "@refref/types";
import { eventIntakeMember, type EventIntake } from "@refref/api-contracts/v1";
import { and, eq, sql } from "drizzle-orm";
import { wakePurchaseAdjustments } from "./adjustments.js";
import {
  factParties,
  lockCodeOwners,
  type Participant,
} from "./participants.js";
import { recordReceipt } from "./fact-evidence.js";
import { enrollAtSignup } from "./signup-enrollment.js";
import { qualifyingEventTypes } from "./attribution.js";
import { identifiedTo, identifyWithFact } from "./identify.js";
import { enrollmentContains, programActiveAt } from "./programs.js";
import {
  subscriptionForIntake,
  verifyPurchaseResource,
} from "./subscriptions.js";
import {
  apiSource,
  fail,
  fingerprint,
  operation,
  sameFacts,
  type Principal,
  type SourceNamespace,
  type Transaction,
} from "./service.js";

/**
 * The unknown-type policy: a type that is not built in, not
 * a qualifying type of the Project, and not named by a
 * benefit rule of the Project is refused before any write, so a misspelled
 * tenant type does not lie idle.
 */
async function knownEventType(
  tx: Transaction,
  projectId: string,
  type: string,
  qualifying: string[],
) {
  if (isBuiltInEventType(type) || qualifying.includes(type)) return;
  const [rule] = await tx
    .select({ id: schema.benefitRule.id })
    .from(schema.benefitRule)
    .where(
      and(
        eq(schema.benefitRule.projectId, projectId),
        eq(schema.benefitRule.eventType, type),
      ),
    )
    .limit(1);
  if (!rule)
    fail(
      "unknown_event_type",
      `No benefit rule or qualifying event type of the Project names the event type ${type}.`,
    );
}

/** A signup body: the member of tenant-defined types refuses `signup`. */
const isSignup = <T extends { type: string }>(
  facts: T,
): facts is Extract<T, { type: "signup" }> => facts.type === "signup";

/**
 * Records a `code` touch for the referral code that the referee entered on
 * the Event, as a click is recorded at its arrival
 * (`createTouch`): a code of the Project, with an
 * enrollment of the owner in the code's Program that contains the time of the
 * touch, in an active Program. Intake ignores any other code; the decision
 * names the code of the fact. The touch is received with its Event and occurs
 * at the time of the Event, or at the receipt when the Event is dated after
 * it: a touch in the future would hold `endEnrollment` of the code owner
 * until that time. The caller holds the party lock; the code-owner lock
 * keeps the enrollment stable until the commit. A self code is recorded, and
 * binding excludes it. `touch_ref_code_event_unique` allows one code touch for
 * each Event.
 */
async function recordRefCode(
  tx: Transaction,
  event: typeof schema.event.$inferSelect,
  refCode: string,
) {
  const { projectId, receivedAt } = event;
  const occurredAt =
    event.occurredAt < receivedAt ? event.occurredAt : receivedAt;
  const [code] = await tx
    .select()
    .from(schema.referralCode)
    .where(
      and(
        eq(schema.referralCode.projectId, projectId),
        eq(schema.referralCode.code, refCode),
      ),
    );
  if (!code) return;
  await lockCodeOwners(tx, projectId, [code.participantId]);
  const [found] = await tx
    .select({ enrollment: schema.programEnrollment, program: schema.program })
    .from(schema.programEnrollment)
    .innerJoin(
      schema.program,
      and(
        eq(schema.program.projectId, schema.programEnrollment.projectId),
        eq(schema.program.id, schema.programEnrollment.programId),
      ),
    )
    .where(
      and(
        eq(schema.programEnrollment.projectId, projectId),
        eq(schema.programEnrollment.participantId, code.participantId),
        eq(schema.programEnrollment.programId, code.programId),
        enrollmentContains(occurredAt),
      ),
    );
  if (!found || !programActiveAt(found.program, occurredAt)) return;
  await tx.insert(schema.touch).values({
    projectId,
    kind: "code",
    refCodeId: code.id,
    enrollmentId: found.enrollment.id,
    participantId: code.participantId,
    programId: code.programId,
    occurredAt,
    receivedAt,
    eventId: event.id,
  });
}

/**
 * The transaction body of event intake: one validated fact from `source`, in
 * its own transaction.
 */
async function acceptEvent(
  tx: Transaction,
  principal: Principal,
  input: EventIntake,
  source: SourceNamespace,
) {
  // Each fact is decided with the list of its arrival.
  const types = await qualifyingEventTypes(tx, input.projectId);
  const qualifying = types.includes(input.type);
  await knownEventType(tx, input.projectId, input.type, types);
  // Create the participant of the fact and the actor, then lock the party.
  const { party, actor } = await factParties(
    tx,
    principal,
    input.projectId,
    "intakeEvent",
    input.participant,
    input.actor,
  );
  // The participant, the actor, and the type are part of the facts; the
  // delivery key and the handle are not.
  const { sourceDeliveryId, ...facts } = input;
  // A purchase key and time are derived from its resource.
  let normalized: EventIntake;
  let sourceEventId: string;
  // Undefined for a signup without a time: it occurs at its receipt.
  let occurredAt: string | undefined;
  // Only a signup carries the handle of its browser.
  let identify: { handle: string } | undefined;
  if ("purchase" in facts) {
    sourceEventId = purchaseSourceEventId(facts.purchase);
    occurredAt = new Date(facts.purchase.paidAt).toISOString();
    normalized = {
      ...facts,
      purchase: { ...facts.purchase, paidAt: occurredAt },
    };
  } else if (isSignup(facts)) {
    const { identify: inline, ...signup } = facts;
    identify = inline;
    // A participant has one signup, so its default key names the participant.
    // The facts keep the request shape, so a retry without
    // a key or a time has the same facts.
    sourceEventId = signup.sourceEventId ?? participantSignupEventId(party.id);
    occurredAt =
      signup.occurredAt === undefined
        ? undefined
        : new Date(signup.occurredAt).toISOString();
    normalized = occurredAt === undefined ? signup : { ...signup, occurredAt };
  } else {
    sourceEventId = facts.sourceEventId;
    occurredAt = new Date(facts.occurredAt).toISOString();
    normalized = { ...facts, occurredAt };
  }
  const stored =
    input.type === "signup" &&
    (await oneSignup(tx, party, source.id, sourceEventId));
  // The handle of the browser where the account was created is identified
  // in the transaction of the signup, so the identification counts for it.
  // A retry of a stored signup is not the identity moment:
  // it identifies no other handle and reports the first result.
  // A signup older than its source is an existing user's, sent later: it is
  // not an identity moment, so it identifies no handle.
  const predatesSource =
    occurredAt !== undefined && new Date(occurredAt) < source.createdAt;
  // The first signup of a new customer enrolls it in the referral Programs
  // that enroll at sign-up, before the handle lock.
  if (input.type === "signup" && !stored && !predatesSource)
    await enrollAtSignup(tx, input.projectId, party.id);
  const identified = identify
    ? stored
      ? await identifiedTo(tx, party, identify.handle)
      : predatesSource
        ? false
        : await identifyWithFact(tx, principal, party, identify)
    : undefined;
  const factsHash = fingerprint(normalized);
  const [created] = await tx
    .insert(schema.event)
    .values({
      projectId: input.projectId,
      participantId: party.id,
      type: input.type,
      sourceNamespaceId: source.id,
      sourceEventId,
      actorParticipantId: actor?.id,
      // Facts use UTC milliseconds: a referral pins the time of its binding
      // Event, which it reads back as a millisecond date.
      occurredAt:
        occurredAt === undefined
          ? sql`date_trunc('milliseconds', statement_timestamp())`
          : new Date(occurredAt),
      // After the party lock, so the receipts of the participant follow the
      // order of its writes.
      receivedAt: sql`statement_timestamp()`,
      normalizedFacts: normalized,
      factsHash,
      qualifying,
      // Every Event gets a decision.
      processingReason: "awaiting_attribution",
    })
    .onConflictDoNothing({
      target: [
        schema.event.projectId,
        schema.event.sourceNamespaceId,
        schema.event.sourceEventId,
      ],
    })
    .returning();
  const event =
    created ??
    (
      await tx
        .select()
        .from(schema.event)
        .where(
          and(
            eq(schema.event.projectId, input.projectId),
            eq(schema.event.sourceNamespaceId, source.id),
            eq(schema.event.sourceEventId, sourceEventId),
          ),
        )
    )[0];
  if (!event) throw new Error("Accepted Event not found");
  sameFacts(event.factsHash, factsHash);
  if (created) {
    if ("purchase" in input) {
      const purchase = input.purchase;
      const subscription = purchase.externalSubscriptionId
        ? await subscriptionForIntake(
            tx,
            input.projectId,
            source.id,
            party.id,
            purchase.externalSubscriptionId,
          )
        : undefined;
      if (subscription && purchase.externalProviderSubscriptionId)
        await verifyPurchaseResource(
          tx,
          input.projectId,
          source.id,
          purchase.externalProviderSubscriptionId,
          subscription.id,
        );
      await tx.insert(schema.purchase).values({
        projectId: input.projectId,
        eventId: event.id,
        participantId: party.id,
        sourceNamespaceId: source.id,
        resourceType: purchase.resourceType,
        externalResourceId: purchase.externalResourceId,
        subscriptionId: subscription?.id,
        paidAt: new Date(purchase.paidAt),
        currency: purchase.currency,
        currencyExponent: purchase.currencyExponent,
        paidAmountMinor: BigInt(purchase.paidAmountMinor),
        taxMinor: BigInt(purchase.taxMinor),
        commissionableAmountMinor: BigInt(purchase.commissionableAmountMinor),
      });
      await wakePurchaseAdjustments(tx, {
        projectId: input.projectId,
        sourceNamespaceId: source.id,
        resourceType: purchase.resourceType,
        externalResourceId: purchase.externalResourceId,
      });
    }
    // The one referral code that the referee entered.
    if (input.refCode !== undefined)
      await recordRefCode(tx, event, input.refCode);
    // The acquisition is the first Event of a type that qualifies at its
    // intake.
    if (event.qualifying)
      await tx
        .insert(schema.acquisition)
        .values({
          projectId: input.projectId,
          participantId: party.id,
          eventId: event.id,
        })
        .onConflictDoNothing({
          target: [
            schema.acquisition.projectId,
            schema.acquisition.participantId,
          ],
        });
  }
  await recordReceipt(
    tx,
    { projectId: input.projectId, participantId: party.id, eventId: event.id },
    source.id,
    sourceDeliveryId,
    factsHash,
  );
  return {
    eventId: event.id,
    participantId: party.id,
    processingState: event.processingState,
    processingReason: event.processingReason,
    // Only a request with `identify` reports it.
    ...(identified !== undefined && { identified }),
  };
}

/**
 * A participant has one signup (`event_signup_unique`). The
 * party lock orders the signups of one participant, so a second signup with
 * another key gets `conflict` before its insert; a retry of the first one
 * continues. True when this signup is already stored.
 */
async function oneSignup(
  tx: Transaction,
  party: Participant,
  sourceNamespaceId: string,
  sourceEventId: string,
) {
  const [signup] = await tx
    .select({
      sourceNamespaceId: schema.event.sourceNamespaceId,
      sourceEventId: schema.event.sourceEventId,
    })
    .from(schema.event)
    .where(
      and(
        eq(schema.event.projectId, party.projectId),
        eq(schema.event.participantId, party.id),
        eq(schema.event.type, "signup"),
      ),
    );
  if (!signup) return false;
  if (
    signup.sourceNamespaceId !== sourceNamespaceId ||
    signup.sourceEventId !== sourceEventId
  )
    fail("conflict", "The participant already has a signup.");
  return true;
}

/**
 * `POST /v1/track/events`: one route for every event type.
 * The member that the body's `type` selects validates it, so a refusal names
 * the fields of that member.
 */
export const intakeEvent = (principal: Principal, input: unknown) =>
  operation(eventIntakeMember(input), principal, input, async (tx, body) =>
    acceptEvent(tx, principal, body, await apiSource(tx, body.projectId)),
  );
