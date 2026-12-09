import { useRef, useState } from "react";
import { toast } from "@refref/ui/components/toast";
import { voidReferralSchema } from "@refref/api-contracts/v1";
import { ConfirmDestructive } from "@refref/ui/components/confirm-destructive";
import { useConsoleMutation } from "../lib/console";
import { voidReasons } from "../lib/reward-rows";

/**
 * Voids one referral with `referrals.void`. The dialog keeps one operation
 * key until the void succeeds, so a retry voids the referral once.
 */
export function VoidReferral({
  projectId,
  referralId,
  referrerName,
  onClose,
}: {
  projectId: string;
  referralId: string;
  referrerName: string;
  onClose: () => void;
}) {
  const key = useRef(crypto.randomUUID());
  const [pending, setPending] = useState(false);
  const mutation = useConsoleMutation("referrals.void", {
    projectId,
    // A void changes the referral, its Rewards, and the Program counts.
    invalidates: [
      "referrals.getAll",
      "referrals.getById",
      "participants.getById",
      "rewards.getAll",
      "events.getAll",
      "analytics.summary",
    ],
  });
  return (
    <ConfirmDestructive
      noteRequired
      open
      onOpenChange={(open) => !open && !pending && onClose()}
      title={`Void the referral by ${referrerName}?`}
      consequence={
        <>
          Each reward of this referral is voided, and later purchases of the
          referred customer earn nothing. The customer cannot be referred again
          in this Project. A void is final. Check your payment records for money
          already paid. Add a note: it stays with the void.
        </>
      }
      reasons={[...voidReasons]}
      confirmLabel="Void referral"
      pending={pending}
      onConfirm={({ reason, note }) => {
        if (!note.trim()) {
          toast.error("Add a note. It stays with the void.");
          return;
        }
        setPending(true);
        mutation
          .mutateAsync({
            referralId,
            operationKey: key.current,
            reasonCode: voidReferralSchema.shape.reasonCode.parse(reason),
            reason: note.trim(),
          })
          .then(
            (result) => {
              toast.success(
                result.rewardIds.length === 0
                  ? "Referral voided. A void is final."
                  : `Referral and ${result.rewardIds.length} ${result.rewardIds.length === 1 ? "reward" : "rewards"} voided. A void is final.`,
              );
              onClose();
            },
            (error: unknown) => {
              toast.error(
                error instanceof Error
                  ? error.message
                  : "The void failed. Try again.",
              );
            },
          )
          .finally(() => setPending(false));
      }}
    />
  );
}
