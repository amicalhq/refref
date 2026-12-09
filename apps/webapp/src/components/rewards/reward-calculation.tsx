import type { ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { Ban, PackageCheck, Undo2 } from "lucide-react";
import { toast } from "@refref/ui/components/toast";
import { Button } from "@refref/ui/components/ui/button";
import {
  customRewardPhrase,
  formatDay,
  formatMinor,
  formatTimestamp,
} from "@refref/ui/lib/format";
import { cn } from "@refref/ui/lib/utils";
import {
  projectHref,
  useConsoleMutation,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../lib/console";
import { methodOption } from "../../lib/delivery";
import { deliveryNote } from "../../lib/delivery-status";
import { DeliveryStatus } from "./delivery-status";
import {
  customRewardText,
  earnedMoney,
  forLabel,
  netMoney,
  nonCashLabel,
  voidedNetMoney,
  voidReasons,
  type RewardRow,
} from "../../lib/reward-rows";
import { capPhrase, validityPhrase } from "../programs/program-model";

/**
 * Who made a statement: a stored principal (`user:…`, `api_key:…`,
 * `system:…`). `system:webhook` is a webhook endpoint's 2xx reply.
 */
const actorLabel = (actor: string) =>
  actor.startsWith("user:")
    ? "by a Console user"
    : actor.startsWith("api_key:")
      ? "by an API key"
      : actor === "system:webhook"
        ? "by the webhook reply"
        : actor === "system:worker"
          ? "by RefRef"
          : "by the system";

type Statement = NonNullable<RewardRow["reward"]["fulfillment"]>;

/** "Mar 3, 10:00 · by the webhook reply · ref grant_1". */
const statementText = (statement: Statement) =>
  [
    formatTimestamp(statement.occurredAt),
    actorLabel(statement.actor),
    ...(statement.externalReference
      ? [`ref ${statement.externalReference}`]
      : []),
  ].join(" · ");

/** One line of the calculation: a label and its value. */
function Line({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[8.5rem_1fr] gap-3 border-t px-3 py-2 first:border-t-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </div>
  );
}

/**
 * The delivery of a Reward: its status and method, why it waits, and who
 * granted, paid, or took it back. The contracts give no history of the
 * delivery, only its current record.
 */
function DeliveryDetail({ reward }: { reward: RewardRow["reward"] }) {
  const { delivery } = reward;
  const note = deliveryNote(reward);
  return (
    <div className="space-y-1">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <DeliveryStatus reward={reward} />
        {delivery && (
          <span className="text-muted-foreground">
            {methodOption(delivery.method, reward.benefitKind).label}
          </span>
        )}
      </div>
      {note && <p className="text-muted-foreground text-[12px]">{note}</p>}
      {reward.fulfillment && (
        <p className="text-muted-foreground text-[12px]">
          {reward.benefitKind === "cash" ? "Paid" : "Granted"}{" "}
          {statementText(reward.fulfillment)}
        </p>
      )}
      {reward.revocation && (
        <p className="text-muted-foreground text-[12px]">
          Taken back {statementText(reward.revocation)}
        </p>
      )}
    </div>
  );
}

/**
 * How a Reward was calculated: the rule and its terms version, the
 * purchase, the formula, the allowance, adjustments, and the void.
 */
export function Calculation({
  row,
  projectId,
  allowanceUsed,
  onVoid,
  canFulfill = false,
}: {
  row: RewardRow;
  projectId: string;
  allowanceUsed: number | undefined;
  /** Opens the void dialog; absent for a voided Reward or a member. */
  onVoid: (() => void) | undefined;
  /**
   * An admin can record that the product granted or took back a reward, or
   * that the operator paid it.
   */
  canFulfill?: boolean;
}) {
  const workspaceId = useUrlWorkspaceId();
  const { reward, purchase, adjustments } = row;
  const rules = useConsoleQuery(
    "benefitRules.getByProgram",
    { programId: reward.programId },
    projectId,
  );
  const terms = useConsoleQuery(
    "benefitRules.terms",
    { ruleId: reward.ruleId },
    projectId,
  );
  const statement = {
    projectId,
    // The Program summary totals each unit by fulfillment.
    invalidates: [
      "rewards.getAll" as const,
      "rewards.getById" as const,
      "analytics.summary" as const,
    ],
    onError: (error: { message: string }) => toast.error(error.message),
  };
  const cash = reward.benefitKind === "cash";
  const fulfill = useConsoleMutation("rewards.fulfill", {
    ...statement,
    onSuccess: () =>
      toast.success(cash ? "Marked as paid." : "Marked as granted."),
  });
  const revoke = useConsoleMutation("rewards.revoke", {
    ...statement,
    onSuccess: () => toast.success("Marked as taken back."),
  });
  const status = reward.fulfillmentStatus;
  // The operator records the delivery of either method.
  const recordable = canFulfill && reward.delivery !== null;
  const rule = rules.data?.find((item) => item.id === reward.ruleId);
  const version = terms.data?.find((item) => item.id === reward.termsVersionId);
  const money = (amount: bigint, currency: string, exponent: number) =>
    formatMinor(amount, currency, exponent);
  const who =
    reward.beneficiaryRole === "subject" ? "member" : "referred customer";
  const rate =
    version?.rateBps !== null && version?.rateBps !== undefined
      ? `${version.rateBps / 100}%`
      : undefined;
  const formula = (): string => {
    if (!version) return "-";
    switch (version.calculation) {
      case "fixed_quantity":
        return `Fixed ${customRewardText(reward.typedBenefitSnapshot) ?? customRewardPhrase(version.quantity ?? 0, null)}${validityPhrase(version.validityDays)}`;
      case "fixed":
        return version.fixedAmountMinor !== null && version.currency
          ? `Fixed ${money(version.fixedAmountMinor, version.currency, version.currencyExponent ?? 2)}`
          : "-";
      case "percentage":
        return purchase
          ? `${rate ?? "-"} of ${money(purchase.commissionableAmountMinor, purchase.currency, purchase.currencyExponent)}`
          : `${rate ?? "-"} of the commissionable amount`;
      case "percentage_discount":
        return `${rate ?? "-"} off`;
    }
  };
  const allowance = !version
    ? "-"
    : `${
        version.durationMode === "once"
          ? `${allowanceUsed ?? 1} of 1 per ${who}`
          : version.durationMode === "fixed"
            ? `Each qualifying purchase for ${version.durationMonths ?? "-"} months per ${who}`
            : `Each qualifying purchase per ${who}, no end`
      }${capPhrase(version.maxRewardsPerBeneficiary)}`;
  const earned = earnedMoney(reward);
  const net = netMoney(reward);
  const exponent = reward.currencyExponent ?? 2;
  // Only the 100 newest adjustments load. A net that the loaded ones do not
  // explain means some are missing; after a void the net is 0, so only a
  // capped list says so. A discount has no money to adjust.
  const loadedAdjustment = adjustments.reduce(
    (sum, adjustment) => sum + adjustment.signedAmountMinor,
    0n,
  );
  const adjustmentsMissing =
    !earned || !net
      ? false
      : reward.void
        ? !row.adjustmentsComplete
        : net.amount - earned.amount !== loadedAdjustment;

  return (
    <div className="bg-frame grid gap-1 rounded-lg border p-1 lg:grid-cols-[1fr_16rem]">
      <dl className="bg-card rounded-md border text-[13px]">
        <Line label="Rule">
          {rule?.name ?? (rules.isLoading ? "Loading…" : "-")}
          {version && (
            <span className="text-muted-foreground">
              {" "}
              · Terms v{version.version}, effective{" "}
              {formatDay(version.effectiveAt)}
            </span>
          )}
        </Line>
        <Line label="Formula">{formula()}</Line>
        <Line label="Purchase">
          {!reward.purchaseId ? (
            <span className="text-muted-foreground">Not a purchase reward</span>
          ) : purchase ? (
            <>
              {money(
                purchase.paidAmountMinor,
                purchase.currency,
                purchase.currencyExponent,
              )}{" "}
              paid
              <span className="text-muted-foreground">
                {" "}
                ·{" "}
                {money(
                  purchase.commissionableAmountMinor,
                  purchase.currency,
                  purchase.currencyExponent,
                )}{" "}
                commissionable
                {purchase.taxMinor > 0n &&
                  ` · ${money(purchase.taxMinor, purchase.currency, purchase.currencyExponent)} tax`}
              </span>
            </>
          ) : (
            <span className="text-muted-foreground">
              Older than the 100 newest purchases
            </span>
          )}
        </Line>
        <Line label="Allowance">{allowance}</Line>
        <Line label="Adjustments">
          {adjustments.length === 0 ? (
            <span className="text-muted-foreground">
              {adjustmentsMissing
                ? "None in the 100 newest adjustments; older ones may be missing"
                : "None"}
            </span>
          ) : (
            <ul className="space-y-0.5">
              {adjustments.map((adjustment) => (
                <li key={adjustment.id} className="tabular-nums">
                  Refund{" "}
                  {money(
                    adjustment.signedAmountMinor,
                    adjustment.currency,
                    exponent,
                  )}
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatDay(adjustment.createdAt)}
                  </span>
                </li>
              ))}
              {adjustmentsMissing && (
                <li className="text-muted-foreground">
                  Older adjustments may be missing: only the 100 newest load
                </li>
              )}
            </ul>
          )}
        </Line>
        <Line label="Delivery">
          <DeliveryDetail reward={reward} />
        </Line>
        {reward.void && (
          <Line label="Void">
            {voidReasons.find((item) => item.value === reward.void?.reasonCode)
              ?.label ?? reward.void.reasonCode}
            : {reward.void.reason}
            <span className="text-muted-foreground">
              {" "}
              ·{" "}
              <span title={reward.void.actor}>
                {actorLabel(reward.void.actor)}
              </span>{" "}
              · {formatTimestamp(reward.void.voidedAt)}
            </span>
          </Line>
        )}
      </dl>
      <div className="bg-card flex flex-col rounded-md border p-3 text-[13px]">
        <div className="text-muted-foreground text-[11px]">
          {reward.void ? "Voided" : "Net amount"}
        </div>
        <div
          className={cn(
            "font-heading text-[22px] leading-tight font-semibold tabular-nums",
            reward.void && "text-muted-foreground line-through",
          )}
        >
          {earned && net
            ? money(
                // A void takes away the net just before it, as the KPI sums.
                (reward.void ? voidedNetMoney(row) : net)?.amount ?? 0n,
                net.currency,
                net.exponent,
              )
            : nonCashLabel(reward)}
        </div>
        <dl className="mt-auto space-y-1 border-t pt-2 text-[12px]">
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Earned</dt>
            <dd className="tabular-nums">
              {earned
                ? money(earned.amount, earned.currency, earned.exponent)
                : nonCashLabel(reward)}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">Adjustments</dt>
            <dd className="tabular-nums">
              {earned && net && !reward.void
                ? money(net.amount - earned.amount, net.currency, net.exponent)
                : "-"}
            </dd>
          </div>
          <div className="flex justify-between gap-2">
            <dt className="text-muted-foreground">For</dt>
            <dd className="truncate">{forLabel(row)}</dd>
          </div>
        </dl>
        {(onVoid !== undefined ||
          (recordable &&
            (status === "pending" || status === "revocation_pending")) ||
          reward.participantId !== reward.beneficiaryParticipantId) && (
          <div className="mt-3 grid gap-1.5">
            {recordable && status === "pending" && (
              <Button
                size="sm"
                variant="outline"
                disabled={fulfill.isPending}
                onClick={() => fulfill.mutate({ rewardId: reward.id })}
              >
                <PackageCheck /> {cash ? "Mark paid" : "Mark granted"}
              </Button>
            )}
            {recordable && status === "revocation_pending" && (
              <Button
                size="sm"
                variant="outline"
                disabled={revoke.isPending}
                onClick={() => revoke.mutate({ rewardId: reward.id })}
              >
                <Undo2 /> Mark taken back
              </Button>
            )}
            {reward.participantId !== reward.beneficiaryParticipantId && (
              <Button
                size="sm"
                variant="outline"
                render={
                  <Link
                    to={projectHref(
                      workspaceId,
                      projectId,
                      `participants/${reward.participantId}`,
                    )}
                  />
                }
                nativeButton={false}
              >
                View referred customer
              </Button>
            )}
            {onVoid && (
              <Button size="sm" variant="outline" onClick={onVoid}>
                <Ban /> Void reward…
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
