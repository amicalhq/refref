import { EntityStatus } from "@refref/ui/components/entity-status";
import {
  deliveryBadge,
  deliveryNote,
  methodShortLabels,
} from "../../lib/delivery-status";
import type { Reward } from "../../lib/reward-rows";

/**
 * The status of a Reward's delivery in the words of its method, with why it
 * waits as its tooltip.
 */
export function DeliveryStatus({ reward }: { reward: Reward }) {
  const badge = deliveryBadge(reward);
  const title = deliveryNote(reward);
  // Each vocabulary has its own statuses, so each kind needs its own call.
  switch (badge.kind) {
    case "manualPayment":
      return (
        <EntityStatus kind="manualPayment" value={badge.value} title={title} />
      );
    case "manualGrant":
      return (
        <EntityStatus kind="manualGrant" value={badge.value} title={title} />
      );
    default:
      return (
        <EntityStatus kind="fulfillment" value={badge.value} title={title} />
      );
  }
}

/** The Delivery cell of the Rewards list: the status, and the method below it. */
export function DeliveryCell({ reward }: { reward: Reward }) {
  const { delivery } = reward;
  return (
    <div className="flex min-w-0 flex-col items-start gap-0.5">
      <DeliveryStatus reward={reward} />
      {delivery && (
        <span className="text-muted-foreground text-[11px]">
          {methodShortLabels[delivery.method]}
        </span>
      )}
    </div>
  );
}
