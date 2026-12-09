import {
  commencementSourceFactId,
  minorUnitsSchema,
  participantSignupEventId,
  purchaseSourceEventId,
  referralIdentifierSchema,
} from "@refref/types";
import { describe, expect, it } from "vitest";
import { apiErrorDetails } from "../error";
import {
  paidHistoryEvidenceIntakeSchema,
  eventIntakeMember,
  eventIntakeSchema,
  subscriptionFactIntakeSchema,
} from "./intake";

const fact = {
  projectId: "prj_1",
  occurredAt: "2026-09-22T10:00:00Z",
  participant: { kind: "group" as const, externalId: "org_acme" },
};
const { occurredAt, ...scope } = fact;
const purchase = {
  ...scope,
  type: "purchase" as const,
  sourceDeliveryId: "delivery-invoice-paid-42",
  purchase: {
    resourceType: "invoice" as const,
    externalResourceId: "inv-42",
    externalSubscriptionId: "contract_9",
    externalProviderSubscriptionId: "subscription-9",
    paidAt: fact.occurredAt,
    currency: "USD",
    currencyExponent: 2,
    paidAmountMinor: "12000",
    taxMinor: "2000",
    commissionableAmountMinor: "10000",
  },
};
const history = {
  projectId: "prj_1",
  sourceEvidenceId: "history:org_acme:2026-09-22T10:05:00Z",
  participant: fact.participant,
  coverage: {
    from: "2026-09-01T00:00:00Z",
    through: "2026-09-22T10:05:00Z",
    complete: true,
    purchaseKeys: [
      {
        resourceType: "invoice",
        externalResourceId: "inv-42",
      },
    ],
  },
  sourceSnapshot: {
    reference: "paid-history-snapshot-42",
    digest: "sha256-of-retained-snapshot",
  },
};

describe("referral identity contracts", () => {
  it("preserves opaque identifiers", () => {
    expect(referralIdentifierSchema.parse(" ID:/Case ")).toBe(" ID:/Case ");
    expect(
      eventIntakeSchema.parse({
        ...fact,
        type: "signup",
        sourceEventId: "signup:c",
        participant: { kind: "individual", externalId: " User:/Case " },
      }).participant.externalId,
    ).toBe(" User:/Case ");
    for (const value of ["", "   ", "a".repeat(513)])
      expect(referralIdentifierSchema.safeParse(value).success).toBe(false);
  });
  it("requires Project scope and rejects caller-supplied identity/credit fields", () => {
    const { projectId: _projectId, ...unscoped } = fact;
    expect(
      eventIntakeSchema.safeParse({ ...unscoped, sourceEventId: "signup:c" })
        .success,
    ).toBe(false);
    for (const extra of [
      { programId: "other" },
      // The contract has no customer fields.
      { externalCustomerId: "org_acme" },
      { customerKind: "account" },
      { actorExternalUserId: "user_1" },
    ])
      expect(
        eventIntakeSchema.safeParse({
          ...fact,
          type: "signup",
          sourceEventId: "signup:c",
          ...extra,
        }).success,
      ).toBe(false);
    // Intake writes no participant name or email.
    for (const extra of [{ name: "Acme" }, { email: "a@example.com" }])
      expect(
        eventIntakeSchema.safeParse({
          ...fact,
          type: "signup",
          sourceEventId: "signup:c",
          participant: { ...fact.participant, ...extra },
        }).success,
      ).toBe(false);
  });
  it("names each party by kind and external ID, and the actor as an individual", () => {
    const signup = { ...fact, type: "signup", sourceEventId: "signup:42" };
    // The kind is part of the participant key.
    for (const kind of ["individual", "group"])
      expect(
        eventIntakeSchema.safeParse({
          ...signup,
          participant: { kind, externalId: "42" },
        }).success,
      ).toBe(true);
    for (const participant of [
      undefined,
      { externalId: "42" },
      { kind: "account", externalId: "42" },
      { kind: "business", externalId: "42" },
      { kind: "group" },
    ])
      expect(
        eventIntakeSchema.safeParse({ ...signup, participant }).success,
      ).toBe(false);
    const actor = { kind: "individual", externalId: "user_carol" };
    expect(eventIntakeSchema.parse({ ...signup, actor }).actor).toEqual(actor);
    // The actor of a group fact is an individual, never a group.
    expect(
      eventIntakeSchema.safeParse({
        ...signup,
        actor: { ...actor, kind: "group" },
      }).success,
    ).toBe(false);
    expect(
      eventIntakeSchema.safeParse({ ...signup, actor: { kind: "individual" } })
        .success,
    ).toBe(false);
  });
  it("refuses a body that names a source namespace", () => {
    const sourceNamespaceId = "src_app_live";
    expect(
      eventIntakeSchema.safeParse({ ...purchase, sourceNamespaceId }).success,
    ).toBe(false);
    expect(
      paidHistoryEvidenceIntakeSchema.safeParse({
        ...history,
        sourceNamespaceId,
      }).success,
    ).toBe(false);
  });
});

describe("one intake contract for every event type", () => {
  const signup = { ...fact, type: "signup", sourceEventId: "signup:42" };
  it("accepts the built-in types and a custom_ type, and reserves the other names", () => {
    expect(eventIntakeSchema.safeParse(signup).success).toBe(true);
    expect(
      eventIntakeSchema.safeParse({
        ...signup,
        type: "custom_review",
        sourceEventId: "review:42",
      }).success,
    ).toBe(true);
    for (const type of ["review", "Signup", "custom-review", "custom_", ""])
      expect(
        eventIntakeSchema.safeParse({ ...signup, type }).success,
        type,
      ).toBe(false);
  });
  it("sends purchase facts only in a purchase body", () => {
    expect(eventIntakeSchema.safeParse(purchase).success).toBe(true);
    // A purchase without its economic facts, and a signup with them.
    // The member that the type selects reports the fields of that member.
    const { purchase: facts, ...withoutFacts } = purchase;
    const missing = eventIntakeMember(withoutFacts).safeParse(withoutFacts);
    expect(missing.success).toBe(false);
    expect(
      missing.error && apiErrorDetails(missing.error).map(({ path }) => path),
    ).toEqual(["purchase"]);
    const misplaced = { ...signup, purchase: facts };
    expect(eventIntakeSchema.safeParse(misplaced).success).toBe(false);
    const issues = eventIntakeMember(misplaced).safeParse(misplaced);
    expect(
      issues.error && apiErrorDetails(issues.error).map(({ path }) => path),
    ).toEqual([""]);
  });
  it("keeps the derived purchase keys for purchases and the derived signup key for a signup without a key", () => {
    for (const sourceEventId of [
      "invoice-paid:inv-42",
      "order-paid:o_1",
      participantSignupEventId("par_1"),
    ])
      for (const type of ["signup", "custom_review"])
        expect(
          eventIntakeSchema.safeParse({ ...signup, type, sourceEventId })
            .success,
        ).toBe(false);
    expect(
      eventIntakeSchema.safeParse({
        ...signup,
        sourceEventId: "invoice-paid-later:inv-42",
      }).success,
    ).toBe(true);
  });
  it("takes a handle to identify only on a signup, and no attribution evidence", () => {
    // The handle comes from a browser cookie: a malformed value is accepted
    // and identifies nothing, so it cannot fail the signup.
    for (const handle of ["hdl_browser_7", " ", "x".repeat(4096)])
      expect(
        eventIntakeSchema.safeParse({ ...signup, identify: { handle } })
          .success,
      ).toBe(true);
    const identify = { handle: "hdl_browser_7" };
    for (const body of [
      // Sales and tenant types carry no browser data.
      { ...signup, type: "custom_review", identify },
      { ...purchase, identify },
      { ...signup, identify: { handle: "x".repeat(4097) } },
      { ...signup, identify: { ...identify, participant: fact.participant } },
      { ...signup, attributionEvidence: { touchIds: [], complete: true } },
    ])
      expect(eventIntakeSchema.safeParse(body).success).toBe(false);
  });
});

describe("facts without evidence", () => {
  const signup = { ...fact, type: "signup", sourceEventId: "signup:42" };
  it("takes a signup without a key or a time, and no other type without them", () => {
    const { sourceEventId: _key, occurredAt: _time, ...keyless } = signup;
    expect(eventIntakeSchema.safeParse(keyless).success).toBe(true);
    expect(
      eventIntakeSchema.safeParse({ ...keyless, occurredAt: fact.occurredAt })
        .success,
    ).toBe(true);
    const custom = { ...keyless, type: "custom_review" };
    const issues = eventIntakeMember(custom).safeParse(custom);
    expect(
      issues.error &&
        apiErrorDetails(issues.error)
          .map(({ path }) => path)
          .sort(),
    ).toEqual(["occurredAt", "sourceEventId"]);
  });
  it("takes one referral code on every Event type", () => {
    const refCode = "FRIEND10";
    for (const body of [
      { ...signup, refCode },
      { ...purchase, refCode },
      // A tenant-defined qualifying type can create a referral from a code.
      { ...signup, type: "custom_demo_booked", refCode },
    ])
      expect(eventIntakeSchema.parse(body)).toMatchObject({ refCode });
    for (const body of [
      // A list of codes is not part of the contract.
      { ...signup, codes: [refCode] },
      { ...purchase, codes: [refCode] },
      { ...signup, type: "custom_review", codes: [refCode] },
      { ...signup, refCode: [refCode] },
      { ...signup, refCode: "" },
      { ...signup, refCode: " " },
    ])
      expect(eventIntakeSchema.safeParse(body).success).toBe(false);
  });
});

describe("canonical facts", () => {
  it("accepts signup without inventing an actor", () => {
    const signup = eventIntakeSchema.parse({
      ...fact,
      type: "signup",
      sourceEventId: "participant-created:org_acme",
    });
    expect(signup.participant).toEqual(fact.participant);
    expect(signup.actor).toBeUndefined();
  });
  it("keeps bigint amounts exact and rejects non-canonical or unsafe values without throwing", () => {
    for (const value of ["0", "9007199254740993", "9223372036854775807"])
      expect(minorUnitsSchema.parse(value)).toBe(value);
    for (const value of [
      1,
      "-1",
      "1.0",
      "01",
      "+1",
      "1e2",
      "garbage",
      "9223372036854775808",
    ]) {
      expect(minorUnitsSchema.safeParse(value).success).toBe(false);
      expect(
        eventIntakeSchema.safeParse({
          ...purchase,
          purchase: { ...purchase.purchase, paidAmountMinor: value },
        }).success,
      ).toBe(false);
    }
  });
  it("derives the purchase key and time on the server and preserves opaque resource IDs", () => {
    expect(eventIntakeSchema.safeParse(purchase).success).toBe(true);
    // The caller cannot send a key or a time that the server derives.
    for (const extra of [
      { sourceEventId: "invoice-paid:inv-42" },
      { occurredAt: fact.occurredAt },
    ])
      expect(
        eventIntakeSchema.safeParse({ ...purchase, ...extra }).success,
      ).toBe(false);
    expect(
      purchaseSourceEventId({
        resourceType: "order",
        externalResourceId: "opaque:/inv-42",
      }),
    ).toBe("order-paid:opaque:/inv-42");
  });
  it("bounds allocation and disallows floats, negative originals, and currency conversion", () => {
    for (const changes of [
      { commissionableAmountMinor: "10001" },
      { taxMinor: "12001" },
      { currency: "usd" },
      { currencyExponent: 1.5 },
      { externalSubscriptionId: undefined },
      {
        amountEvidence: {
          subtotalExTaxMinor: "12000",
          discountExTaxMinor: "2000",
          paymentIds: ["payment-40"],
        },
      },
    ])
      expect(
        eventIntakeSchema.safeParse({
          ...purchase,
          purchase: { ...purchase.purchase, ...changes },
        }).success,
      ).toBe(false);
  });
  it("separates commencement from non-rewardable status facts", () => {
    const start = {
      ...fact,
      externalSubscriptionId: "contract_9",
      kind: "subscription.started",
      commencementPhase: "trial",
    };
    expect(subscriptionFactIntakeSchema.safeParse(start).success).toBe(true);
    // Only an Event identifies a handle or carries a referral code.
    for (const field of [
      { identify: { handle: "hdl_browser_7" } },
      { refCode: "FRIEND10" },
    ])
      expect(
        subscriptionFactIntakeSchema.safeParse({ ...start, ...field }).success,
      ).toBe(false);
    // The server derives the commencement key.
    expect(
      subscriptionFactIntakeSchema.safeParse({
        ...start,
        sourceFactId: "commencement:contract_9",
      }).success,
    ).toBe(false);
    expect(commencementSourceFactId("contract_9")).toBe(
      "commencement:contract_9",
    );
    expect(
      subscriptionFactIntakeSchema.safeParse({
        ...start,
        kind: "subscription.activated",
      }).success,
    ).toBe(false);
    expect(
      subscriptionFactIntakeSchema.safeParse({
        ...fact,
        sourceFactId: "activated:contract_9",
        externalSubscriptionId: "contract_9",
        kind: "subscription.activated",
      }).success,
    ).toBe(true);
  });
});

describe("paid-history contracts", () => {
  it("accepts the paid-history manifest and requires ordered, unique purchase keys", () => {
    expect(paidHistoryEvidenceIntakeSchema.safeParse(history).success).toBe(
      true,
    );
    for (const coverage of [
      { ...history.coverage, through: "2026-08-01T00:00:00Z" },
      {
        ...history.coverage,
        purchaseKeys: [
          ...history.coverage.purchaseKeys,
          ...history.coverage.purchaseKeys,
        ],
      },
    ])
      expect(
        paidHistoryEvidenceIntakeSchema.safeParse({ ...history, coverage })
          .success,
      ).toBe(false);
    expect(
      paidHistoryEvidenceIntakeSchema.safeParse({
        ...history,
        sourceSnapshot: {},
      }).success,
    ).toBe(false);
    // A proof belongs to the participant, not to a rule.
    for (const extra of [{ allowanceId: "bypass" }, { ruleId: "rule_sale" }])
      expect(
        paidHistoryEvidenceIntakeSchema.safeParse({ ...history, ...extra })
          .success,
      ).toBe(false);
    const { participant: _participant, ...unnamed } = history;
    expect(paidHistoryEvidenceIntakeSchema.safeParse(unnamed).success).toBe(
      false,
    );
  });
});

it("accepts only a positive source-attested order index", () => {
  expect(
    eventIntakeSchema.parse({
      ...purchase,
      purchase: { ...purchase.purchase, sourceOrderIndex: 1 },
    }),
  ).toMatchObject({ purchase: { sourceOrderIndex: 1 } });
  for (const sourceOrderIndex of [
    0,
    -1,
    1.5,
    "1",
    null,
    Number.MAX_SAFE_INTEGER + 1,
  ])
    expect(
      eventIntakeSchema.safeParse({
        ...purchase,
        purchase: { ...purchase.purchase, sourceOrderIndex },
      }).success,
    ).toBe(false);
});
