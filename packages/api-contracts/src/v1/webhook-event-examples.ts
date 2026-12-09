import type { WebhookEventType } from "@refref/types";
import type { PublicReward } from "./reward-delivery";
import type { WebhookEventData } from "./webhook-events";

const at = "2026-10-04T12:00:00.000Z";
const referrer = {
  participantId: "prt_example_referrer",
  kind: "individual",
  externalId: "example-referrer",
} as const;
const referee = {
  participantId: "prt_example_referee",
  kind: "individual",
  externalId: "example-referee",
} as const;
/**
 * The `data` of a sample event of `type` in the Project `projectId`. A test
 * delivery from the Console sends it, and the API documentation shows it.
 * Its RefRef IDs end in `_example` and its external IDs start with
 * `example-`, so a receiver can tell it from a real event.
 */
export function webhookEventExample<T extends WebhookEventType>(
  type: T,
  projectId: string,
): WebhookEventData<T> {
  const reward: PublicReward = {
    id: "rwd_example",
    projectId,
    programId: "prg_example",
    ruleId: "brl_example",
    termsVersionId: "rtv_example",
    eventId: "ev_example_purchase",
    beneficiaryRole: "referrer",
    beneficiary: referrer,
    benefitKind: "custom",
    money: null,
    discount: null,
    custom: {
      quantity: 500,
      customUnitId: "cun_example",
      unitKey: "storage_mb",
      unitName: "MB of storage",
      unitNamePlural: "MB of storage",
      validityDays: null,
    },
    earnedAt: at,
    fulfillmentStatus: "pending",
    fulfillment: null,
    revocation: null,
    delivery: {
      method: "operator",
      status: "pending",
      reason: "awaiting_operator",
    },
    void: null,
  };
  const examples: { [K in WebhookEventType]: WebhookEventData<K> } = {
    "participant.created": { participant: referee },
    "referral.created": {
      referral: {
        id: "ref_example",
        programId: "prg_example",
        referrer,
        referee,
        touchKind: "click",
        bindingEventId: "ev_example_signup",
        bindingSubscriptionFactId: null,
        boundAt: at,
      },
    },
    "referral.voided": {
      referral: {
        id: "ref_example",
        programId: "prg_example",
        referrer,
        referee,
      },
      void: {
        id: "rfv_example",
        reasonCode: "fraud",
        reason: "The referee is a second account of the referrer.",
        voidedAt: at,
      },
      rewardIds: ["erw_example"],
    },
    "event.recorded": {
      event: {
        id: "ev_example_purchase",
        type: "purchase",
        participant: referee,
        actor: null,
        sourceEventId: "invoice:inv-123",
        occurredAt: at,
        purchase: {
          resourceType: "invoice",
          externalResourceId: "inv-123",
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: "4900",
          taxMinor: "0",
          commissionableAmountMinor: "4900",
        },
      },
      attribution: {
        outcome: "attributed",
        reason: "recorded_lead_preserved",
        referralId: "ref_example",
        programId: "prg_example",
        referrer,
      },
    },
    "reward.earned": { reward },
    "reward.voided": {
      reward: {
        ...reward,
        fulfillmentStatus: "cancelled",
        delivery: { ...reward.delivery, status: "cancelled", reason: null },
        void: {
          id: "rvd_example",
          reasonCode: "fraud",
          reason: "Duplicate account.",
          voidedAt: at,
        },
      },
    },
    "reward.fulfilled": {
      reward: {
        ...reward,
        fulfillmentStatus: "fulfilled",
        fulfillment: {
          id: "rf_example",
          externalReference: "grant_77",
          occurredAt: at,
          actor: "api",
        },
        delivery: { ...reward.delivery, status: "fulfilled", reason: null },
      },
    },
    "reward.revoked": {
      reward: {
        ...reward,
        fulfillmentStatus: "revoked",
        fulfillment: {
          id: "rf_example",
          externalReference: "grant_77",
          occurredAt: at,
          actor: "api",
        },
        revocation: {
          id: "rrv_example",
          externalReference: null,
          occurredAt: at,
          actor: "api",
        },
        delivery: { ...reward.delivery, status: "revoked", reason: null },
        void: {
          id: "rvd_example",
          reasonCode: "fraud",
          reason: "Duplicate account.",
          voidedAt: at,
        },
      },
    },
  };
  return examples[type];
}
