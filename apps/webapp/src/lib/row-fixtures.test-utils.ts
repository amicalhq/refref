import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";

/** Records of the Console contracts for the unit tests of the row helpers. */
type Referral = ConsoleResponse<"referrals.getAll">[number];
type Purchase = ConsoleResponse<"events.purchases">[number];
type Reward = ConsoleResponse<"rewards.getAll">[number];
type Participant = ConsoleResponse<"participants.getAll">[number];
type Program = ConsoleResponse<"program.getAll">[number];

const at = new Date("2026-09-01T12:00:00.000Z");
const record = (id: string) => ({
  id,
  projectId: "project-a",
  createdAt: at,
  updatedAt: at,
});

export const referralOf = (
  id: string,
  refereeParticipantId: string,
  bindingOccurredAt: Date,
  overrides: Partial<Referral> = {},
): Referral => ({
  ...record(id),
  referrerParticipantId: "referrer-a",
  refereeParticipantId,
  enrollmentId: "enrollment-a",
  programId: "program-a",
  touchId: "touch-a",
  touchKind: "click",
  bindingEventId: "event-a",
  bindingSubscriptionFactId: null,
  bindingOccurredAt,
  selectedAt: bindingOccurredAt,
  policyVersionId: "policy-a",
  void: null,
  ...overrides,
});

export const purchaseOf = (
  id: string,
  participantId: string,
  paidAt: Date,
  overrides: Partial<Purchase> = {},
): Purchase => ({
  ...record(id),
  eventId: `event-${id}`,
  eventType: "purchase",
  participantId,
  resourceType: "invoice",
  externalResourceId: `invoice-${id}`,
  subscriptionId: null,
  paidAt,
  currency: "USD",
  currencyExponent: 2,
  paidAmountMinor: 10000n,
  taxMinor: 0n,
  commissionableAmountMinor: 10000n,
  ...overrides,
});

export const rewardOf = (
  id: string,
  overrides: Partial<Reward> = {},
): Reward => ({
  ...record(id),
  evaluationId: `evaluation-${id}`,
  participantId: "referee-a",
  programId: "program-a",
  ruleId: "rule-a",
  termsVersionId: "terms-a",
  allowanceId: null,
  beneficiaryRole: "referrer",
  beneficiaryParticipantId: "referrer-a",
  benefitKind: "cash",
  amountMinor: 2500n,
  currency: "USD",
  currencyExponent: 2,
  typedBenefitSnapshot: null,
  fulfillmentStatus: "pending",
  fulfillment: null,
  revocation: null,
  delivery: {
    method: "manual",
    status: "pending",
    reason: "awaiting_operator",
  },
  purchaseId: null,
  void: null,
  netAmountMinor: 2500n,
  ...overrides,
});

export const participantOf = (
  id: string,
  overrides: Partial<Participant> = {},
): Participant => ({
  ...record(id),
  kind: "individual",
  externalId: `ext-${id}`,
  name: null,
  email: null,
  isReferrer: false,
  isReferee: false,
  ...overrides,
});

export const programOf = (
  id: string,
  overrides: Partial<Program> = {},
): Program => ({
  ...record(id),
  kind: "referral",
  name: `Program ${id}`,
  status: "active",
  startDate: null,
  endDate: null,
  config: null,
  enrollmentCount: 0,
  referralCount: 0,
  ...overrides,
});
