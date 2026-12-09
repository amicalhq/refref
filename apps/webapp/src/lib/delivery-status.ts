import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import type {
  FulfillmentMethod,
  FulfillmentReason,
  FulfillmentStatus,
} from "@refref/types";
import {
  statusVocabulary,
  type StatusValue,
} from "@refref/ui/components/status-vocabulary";

/**
 * The status of a Reward's delivery as the Rewards page shows it: the method
 * in short, its status in the words of the method, and why it waits. It is
 * apart from `delivery.ts`, so the Rewards page loads only what it shows.
 */

type Reward = ConsoleResponse<"rewards.getAll">[number];
type DeliveredReward = Pick<
  Reward,
  "benefitKind" | "delivery" | "fulfillmentStatus"
>;

/** The method in the table: short, and the same for every benefit kind. */
export const methodShortLabels: Record<FulfillmentMethod, string> = {
  operator: "Through your product",
  manual: "By hand",
};

/** Why a delivery waits, in operator words, for each method. */
const reasonTexts: Record<
  FulfillmentMethod,
  Record<FulfillmentReason, string>
> = {
  operator: {
    awaiting_operator: "It waits for your product to confirm the grant.",
    purchase_refunded:
      "The qualifying purchase was fully refunded. Take the reward back in your product, then record it.",
  },
  manual: {
    awaiting_operator: "It waits for you to record it.",
    purchase_refunded:
      "The qualifying purchase was fully refunded. Take the reward back, then record it.",
  },
};

/**
 * Why a delivery waits: the tooltip of its status. Undefined when the status
 * says it all.
 */
export function deliveryNote(reward: DeliveredReward): string | undefined {
  const { delivery } = reward;
  return delivery?.reason
    ? reasonTexts[delivery.method][delivery.reason]
    : undefined;
}

/**
 * Each status of a delivery in words that fit every method: the Delivery
 * filter of the Rewards page lists the Rewards of all methods.
 */
export const deliveryStatusLabels: Record<FulfillmentStatus, string> = {
  pending: "Waiting",
  fulfilled: "Done",
  cancelled: "Cancelled",
  revocation_pending: "To take back",
  revoked: "Taken back",
};

/**
 * The vocabulary entry of a delivery status, in the words of its method.
 * `fulfillment` names every status; `manualPayment` and `manualGrant` name
 * only the statuses that their method reaches.
 */
type DeliveryBadge =
  | { kind: "fulfillment"; value: FulfillmentStatus }
  | { kind: "manualPayment"; value: StatusValue<"manualPayment"> }
  | { kind: "manualGrant"; value: StatusValue<"manualGrant"> };

const isKey = <Key extends string>(
  entries: Record<Key, unknown>,
  value: string,
): value is Key => value in entries;

/**
 * The status of a Reward's delivery in the words of its method: the
 * operator's own payment of cash or grant by hand, or the grant of the
 * operator's product. A status that a method never reaches falls back to the
 * words of the product grant. `fulfillmentStatus` is the status of the
 * delivery record (core reads it as `pending` without one).
 */
export function deliveryBadge(reward: DeliveredReward): DeliveryBadge {
  const status = reward.fulfillmentStatus;
  if (reward.delivery?.method === "manual") {
    if (
      reward.benefitKind === "cash" &&
      isKey(statusVocabulary.manualPayment, status)
    )
      return { kind: "manualPayment", value: status };
    if (
      reward.benefitKind !== "cash" &&
      isKey(statusVocabulary.manualGrant, status)
    )
      return { kind: "manualGrant", value: status };
  }
  return { kind: "fulfillment", value: status };
}
