import { useMemo } from "react";
import type { ConsoleResponse } from "@refref/api-contracts/apps/v1";
import { useConsoleQuery } from "./console";
import { uniqueById } from "./customer-rows";

type Participant = ConsoleResponse<"participants.getAll">[number];
type Purchase = ConsoleResponse<"events.purchases">[number];
type Reward = ConsoleResponse<"rewards.getAll">[number];
type Referral = ConsoleResponse<"referrals.getAll">[number];
type Program = ConsoleResponse<"program.getAll">[number];

/**
 * How far a referral got. "Signed up or later" is a referral with no loaded
 * purchase that is older than every loaded purchase: its purchase, if any,
 * is older than the 100 newest, so the Console cannot tell.
 */
export type ReferralStage = "Signed up" | "Signed up or later" | "Purchased";

/** `events.purchases` returns the 100 newest purchases. */
export const purchaseLimit = 100;

/** Why a stage is "Signed up or later", for a tooltip. */
export const unknownStageNote = `A purchase older than the ${purchaseLimit} newest purchases is not loaded, so this referral may have bought.`;

/**
 * The oldest moment from which every purchase is loaded: a full list of the
 * newest purchases misses those older than its oldest one.
 */
export function purchasesCoveredFrom(purchases: { paidAt: Date }[]): number {
  if (purchases.length < purchaseLimit) return Number.NEGATIVE_INFINITY;
  return purchases.reduce(
    (min, purchase) => Math.min(min, purchase.paidAt.getTime()),
    Number.POSITIVE_INFINITY,
  );
}

/**
 * The stage of a referral from the purchases of its referee that are
 * loaded. A purchase follows the referral, so a referral that is newer than
 * `coveredFrom` with no loaded purchase has none.
 */
export function referralStage(
  bindingOccurredAt: Date,
  purchases: number,
  coveredFrom: number,
): ReferralStage {
  if (purchases > 0) return "Purchased";
  return bindingOccurredAt.getTime() >= coveredFrom
    ? "Signed up"
    : "Signed up or later";
}

/** A referral with the names, stage, revenue, and reward the list shows. */
export interface ReferralRow {
  referral: Referral;
  referrer: Participant | undefined;
  referee: Participant | undefined;
  programName: string;
  stage: ReferralStage;
  purchases: Purchase[];
  /** Rewards earned for this referral, by beneficiary. */
  rewards: Reward[];
}

/**
 * The rows of the Referrals page. The Console contracts return IDs only, so
 * the page joins referrals with participants, Programs, the newest
 * purchases, and rewards on the client. This covers only the loaded pages.
 */
export function useReferralRows(projectId: string, offset: number) {
  const referrals = useConsoleQuery("referrals.getAll", { offset }, projectId);
  // Participant pages of 50 (core page size). Names come from the first
  // five pages only.
  const participantPages = [
    useConsoleQuery("participants.getAll", { offset: 0 }, projectId),
    useConsoleQuery("participants.getAll", { offset: 50 }, projectId),
    useConsoleQuery("participants.getAll", { offset: 100 }, projectId),
    useConsoleQuery("participants.getAll", { offset: 150 }, projectId),
    useConsoleQuery("participants.getAll", { offset: 200 }, projectId),
  ];
  const programs = useConsoleQuery("program.getAll", {}, projectId);
  const purchases = useConsoleQuery(
    "events.purchases",
    { offset: 0 },
    projectId,
  );
  // Reward pages of 50, the first five only; see the gap above.
  const rewardPages = [
    useConsoleQuery("rewards.getAll", { offset: 0 }, projectId),
    useConsoleQuery("rewards.getAll", { offset: 50 }, projectId),
    useConsoleQuery("rewards.getAll", { offset: 100 }, projectId),
    useConsoleQuery("rewards.getAll", { offset: 150 }, projectId),
    useConsoleQuery("rewards.getAll", { offset: 200 }, projectId),
  ];
  // The joined rows keep their identity until a query's data changes: the
  // data grid resets expanded rows when its data changes identity.
  const { rewards, people, rows } = useMemo(() => {
    // A page can repeat a row when a new Reward shifts the offsets.
    const rewards = uniqueById(rewardPages.flatMap((page) => page.data ?? []));
    const people = new Map(
      participantPages.flatMap((page) => page.data ?? []).map((p) => [p.id, p]),
    );
    const rows = referrals.data
      ? joinReferralRows(
          referrals.data,
          people,
          programs.data ?? [],
          purchases.data ?? [],
          rewards,
        )
      : undefined;
    return { rewards, people, rows };
    // The page arrays are new each render; their data is what matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    referrals.data,
    programs.data,
    purchases.data,
    participantPages[0]?.data,
    participantPages[1]?.data,
    participantPages[2]?.data,
    participantPages[3]?.data,
    participantPages[4]?.data,
    rewardPages[0]?.data,
    rewardPages[1]?.data,
    rewardPages[2]?.data,
    rewardPages[3]?.data,
    rewardPages[4]?.data,
  ]);

  // The rows wait for every query, so a stage, revenue, or reward is never
  // shown from a part of the data. `events.purchases` has only the 100
  // newest purchases, so an older purchase is not seen:
  // such a referral's stage is "Signed up or later".
  const queries = [
    referrals,
    programs,
    purchases,
    ...participantPages,
    ...rewardPages,
  ];
  const error = queries.find((query) => query.error)?.error ?? null;
  const isLoading = queries.some((query) => query.isLoading);
  return {
    rows: isLoading || error ? undefined : rows,
    programs: programs.data ?? [],
    /** The newest purchases and the loaded rewards, for summaries. */
    purchases: purchases.data ?? [],
    rewards,
    people,
    isLoading,
    error,
  };
}

/** Joins referrals with names, Programs, purchases, and rewards. */
export function joinReferralRows(
  referrals: Referral[],
  people: Map<string, Participant>,
  programs: Program[],
  purchases: Purchase[],
  rewards: Reward[],
): ReferralRow[] {
  const programNames = new Map(programs.map((p) => [p.id, p.name]));
  const coveredFrom = purchasesCoveredFrom(purchases);
  return uniqueById(referrals).map((referral) => {
    const bought = purchases.filter(
      (purchase) => purchase.participantId === referral.refereeParticipantId,
    );
    return {
      referral,
      referrer: people.get(referral.referrerParticipantId),
      referee: people.get(referral.refereeParticipantId),
      programName: programNames.get(referral.programId) ?? "Program",
      stage: referralStage(
        referral.bindingOccurredAt,
        bought.length,
        coveredFrom,
      ),
      purchases: bought,
      rewards: rewards.filter(
        (reward) =>
          reward.participantId === referral.refereeParticipantId &&
          reward.programId === referral.programId,
      ),
    };
  });
}

/**
 * Signup to paid as a share of the referrals whose stage is known: a
 * "Signed up or later" referral counts neither as paid nor as unpaid.
 */
export function paidShare(rows: { stage: ReferralStage }[]) {
  const paid = rows.filter((row) => row.stage === "Purchased").length;
  const known = rows.filter((row) => row.stage !== "Signed up or later").length;
  return { paid, known };
}

/** A display name of a participant, or its external ID, or a short ID. */
export function participantName(
  participant: Participant | undefined,
  id: string,
): string {
  return participant?.name ?? participant?.externalId ?? `${id.slice(0, 10)}…`;
}
