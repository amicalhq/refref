import { EntityStatus } from "@refref/ui/components/entity-status";
import { formatTotals, sumByCurrency, type Money } from "@refref/ui/lib/format";
import { unknownStageNote, type ReferralStage } from "../lib/referral-rows";

/*
 * Parts of a customer profile that its page and its Referrals tab, which
 * loads on its own, both show.
 */

/** Money as text; an empty total is "0" when the data is whole, else "-". */
export const moneyText = (money: Money[], complete: boolean) =>
  money.length > 0 ? formatTotals(sumByCurrency(money)) : complete ? "0" : "-";

/** The stage of a referral; an unknown stage says why beside it. */
export function StageStatus({ stage }: { stage: ReferralStage }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <EntityStatus
        kind="referral"
        value={stage === "Purchased" ? "purchased" : "signed_up"}
      />
      {stage === "Signed up or later" && (
        <span
          title={unknownStageNote}
          className="text-muted-foreground text-[11px] whitespace-nowrap"
        >
          or later
        </span>
      )}
    </span>
  );
}
