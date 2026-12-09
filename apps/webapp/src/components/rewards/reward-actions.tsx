import { useRef, useState } from "react";
import { toast } from "@refref/ui/components/toast";
import { voidRewardSchema } from "@refref/api-contracts/apps/v1";
import { ConfirmDestructive } from "@refref/ui/components/confirm-destructive";
import { MoneyTotal } from "@refref/ui/components/money-total";
import { useConsoleMutation } from "../../lib/console";
import {
  nameOf,
  netMoney,
  voidReasons,
  type RewardRow,
} from "../../lib/reward-rows";

/**
 * Voids the chosen Rewards with `rewards.void`. Each Reward keeps one
 * operation key until it is voided, so a retry voids it once. After a
 * partial failure the dialog stays open with the Rewards that failed.
 */
export function VoidRewards({
  projectId,
  targets,
  onDone,
  onCancel,
  onPartial,
}: {
  projectId: string;
  targets: RewardRow[];
  onDone: () => void;
  onCancel: () => void;
  onPartial: (remaining: RewardRow[]) => void;
}) {
  const keys = useRef(new Map<string, string>());
  const [pending, setPending] = useState(false);
  const mutation = useConsoleMutation("rewards.void", {
    projectId,
    // A void changes the Reward, its net amount, and the Program counts.
    invalidates: ["rewards.getAll", "analytics.summary"],
  });
  const keyOf = (rewardId: string) => {
    const key = keys.current.get(rewardId) ?? crypto.randomUUID();
    keys.current.set(rewardId, key);
    return key;
  };
  const total = targets.flatMap((row) => {
    const money = netMoney(row.reward);
    return money ? [money] : [];
  });
  const one = targets.length === 1;
  const first = targets[0];
  // RefRef does not know what the operator paid or granted itself.
  const paymentNote = "Check your payment records for money already paid.";

  return (
    <ConfirmDestructive
      noteRequired
      open
      onOpenChange={(open) => !open && !pending && onCancel()}
      title={
        one && first
          ? `Void the reward of ${nameOf(first.beneficiary, first.reward.beneficiaryParticipantId)}?`
          : `Void ${targets.length} rewards?`
      }
      consequence={
        <>
          The net amount of{" "}
          {one ? "this reward" : `these ${targets.length} rewards`}
          {total.length > 0 && (
            <>
              {" "}
              (<MoneyTotal items={total} />)
            </>
          )}{" "}
          becomes zero. A void is final. {paymentNote} Add a note: it stays with
          the void.
        </>
      }
      reasons={[...voidReasons]}
      confirmLabel={one ? "Void reward" : `Void ${targets.length} rewards`}
      pending={pending}
      onConfirm={({ reason, note }) => {
        if (!note.trim()) {
          toast.error("Add a note. It stays with the void.");
          return;
        }
        const reasonCode = voidRewardSchema.shape.reasonCode.parse(reason);
        setPending(true);
        void Promise.allSettled(
          targets.map((row) =>
            mutation.mutateAsync({
              rewardId: row.reward.id,
              operationKey: keyOf(row.reward.id),
              reasonCode,
              reason: note.trim(),
            }),
          ),
        ).then((results) => {
          setPending(false);
          const failed = targets.filter(
            (_, index) => results[index]?.status === "rejected",
          );
          const failure = results.find(
            (result) => result.status === "rejected",
          );
          for (const row of targets)
            if (!failed.includes(row)) keys.current.delete(row.reward.id);
          if (failure) {
            toast.error(
              failure.reason instanceof Error
                ? failure.reason.message
                : "The void failed. Try again.",
            );
            onPartial(failed);
            return;
          }
          toast.success(
            one
              ? "Reward voided. A void is final."
              : `${targets.length} rewards voided. A void is final.`,
          );
          onDone();
        });
      }}
    />
  );
}
