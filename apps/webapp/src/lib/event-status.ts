import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import type {
  AttributionReason,
  EventProcessingReason,
  touchKinds,
} from "@refref/types";
import { formatAgo } from "@refref/ui/lib/format";
import type { EventStatus } from "./search-values";

export type ConsoleEvent = ConsoleResponse<"events.getAll">[number];

/**
 * The Console status of an Event, from its processing fields:
 *
 * - `complete` is processed. The worker clears the reason on completion, so
 *   core has no "ignored" signal yet.
 * - `pending` with `processing_error` is retrying: the worker records the
 *   failure and tries again later, without an attempt limit, so no Event is
 *   ever "failed" today.
 * - any other `pending` Event waits for its turn in the queue.
 */
export function eventStatus(event: ConsoleEvent): EventStatus {
  if (event.processingState === "complete") return "processed";
  return event.processingReason === "processing_error" ? "retrying" : "pending";
}

/** Why a pending Event waits, in operator words. */
export const processingReasonLabels: Record<EventProcessingReason, string> = {
  awaiting_attribution: "Waits for attribution",
  fact_in_future: "Its time is in the future; it waits until then",
  subscription_origin_unresolved:
    "The start of its subscription is not known yet",
  reward_evaluation_pending: "Attributed; rewards are not evaluated yet",
  historical_attribution_pending:
    "Earlier events of this participant are not attributed yet",
  paid_history_incomplete: "The paid history of this participant is incomplete",
  paid_history_requires_reconciliation: "The paid history needs reconciliation",
  paid_anchor_unresolved: "The first paid purchase is not known yet",
  processing_error: "Processing failed; RefRef tries again",
};

/** Why an Event got its attribution decision, in operator words. */
export const attributionReasonLabels: Record<AttributionReason, string> = {
  latest_eligible_touch:
    "Credited to the latest referral link visit before it, in the attribution window.",
  referral_code_on_fact: "Credited to the referral code sent with the event.",
  recorded_lead_preserved:
    "Credited to the referral that this customer already has.",
  subscription_origin_preserved:
    "Credited to the referral of the purchase that started the subscription.",
  no_eligible_touch:
    "Not credited: no referral link visit or referral code in the attribution window.",
  self_touch_excluded:
    "Not credited: the only referral link or code was the customer's own.",
  referral_voided:
    "Not credited: an operator voided the referral of this customer.",
  existing_customer_excluded:
    "Not credited: the customer paid before the referral, so they are an existing customer.",
  predates_attribution_policy:
    "Not credited: it happened before referral tracking started in this Project.",
  predates_recorded_lead:
    "Not credited: it happened before the customer's referral started.",
  predates_subscription_commencement:
    "Not credited: it happened before its subscription started.",
  predates_source_namespace:
    "Not credited: the signup is older than the source that sent it.",
  not_qualifying_type:
    "No referral: this event type does not start referrals, and the customer has no referral.",
};

/**
 * Why a rule earned no reward for an Event, in operator words. The reason is
 * open text in the contract; an unknown one shows as its words.
 */
const evaluationReasonLabels: Record<string, string> = {
  terms_disabled: "the terms were off",
  nonpositive_revenue: "the purchase had no commissionable amount",
  referrer_not_enrolled: "the referrer was not enrolled",
  once_allowance_consumed: "the one-time reward was already earned",
  outside_reward_period: "it was after the reward period",
  amount_zero: "the reward came to zero",
  beneficiary_cap_reached: "the reward limit was reached",
};
export const evaluationReasonLabel = (reason: string) =>
  evaluationReasonLabels[reason] ?? reason.replaceAll("_", " ");

/** A touch, the referral evidence that wins a decision, in operator words. */
export const touchKindLabels: Record<(typeof touchKinds)[number], string> = {
  click: "Referral link visit",
  code: "Referral code on the event",
  recorded: "Referral recorded by your team",
};

/** The Console status of the events that the Project's server sends. */
type TrackingStatus = "connected" | "quiet" | "not_set_up" | "errors";

const day = 24 * 60 * 60 * 1000;

/**
 * The status of the server events from the loaded Events, newest first.
 * Core has no summary of the last event or the error rate, so this reads the loaded page only: "errors" when an Event received in the
 * last 24 hours is retrying after a processing error.
 */
export function serverEventsSummary(events: ConsoleEvent[], now = Date.now()) {
  const last = events.reduce<Date | undefined>(
    (newest, event) =>
      !newest || event.receivedAt > newest ? event.receivedAt : newest,
    undefined,
  );
  const retrying = events.filter((event) => eventStatus(event) === "retrying");
  const recentErrors = retrying.filter(
    (event) => now - event.receivedAt.getTime() < day,
  ).length;
  const status: TrackingStatus = !last
    ? "not_set_up"
    : recentErrors > 0
      ? "errors"
      : now - last.getTime() < day
        ? "connected"
        : "quiet";
  return { status, last, errors: retrying.length, total: events.length };
}

/** When a pending Event is tried again: "Due now" once its time passed. */
export const nextAttemptText = (at: Date, now = new Date()) =>
  at <= now ? "Due now" : formatAgo(at, now);

/** JSON for display; a bigint shows as its decimal string. */
export const prettyJson = (value: unknown): string =>
  JSON.stringify(
    value,
    (_key, item: unknown) =>
      typeof item === "bigint" ? item.toString() : item,
    2,
  );
