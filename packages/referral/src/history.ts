import { schema } from "@refref/coredb";
import { and, desc, eq, gte, inArray, lte } from "drizzle-orm";
import {
  historicalTerms,
  qualify,
  type Rule,
  type Terms,
} from "./qualification.js";
import { binaryCompare, type Transaction } from "./service.js";

type Allowance = typeof schema.benefitAllowance.$inferSelect;
/** Why a purchase allowance waits for paid history. */
export type PaidHistoryWait =
  | "paid_history_incomplete"
  | "paid_history_requires_reconciliation"
  | "historical_attribution_pending"
  | "paid_anchor_unresolved";
const key = (type: string, resource: string) =>
  JSON.stringify([type, resource]);

/**
 * Finalizes the purchase anchor of an unresolved allowance from the paid
 * history of the referee `participantId`. The caller holds the
 * stable rule publication lock and the allowance lock. After finalization,
 * nothing reads paid history for the allowance again.
 */
export async function resolvePaidAnchor(
  tx: Transaction,
  rule: Rule,
  versions: Terms[],
  participantId: string,
  allowanceId: string,
  paidAt: Date,
): Promise<{ pending: PaidHistoryWait } | { allowance: Allowance }> {
  // Anchor candidates start at the rule, or for a referral role at the later
  // of the rule and the recorded lead of the referee. An
  // attributed decision always has a Referral.
  const subject = rule.beneficiaryRole === "subject";
  let lowerBound = rule.initialEffectiveAt;
  if (!subject) {
    const [referral] = await tx
      .select({ bindingOccurredAt: schema.referral.bindingOccurredAt })
      .from(schema.referral)
      .where(
        and(
          eq(schema.referral.projectId, rule.projectId),
          eq(schema.referral.refereeParticipantId, participantId),
        ),
      );
    if (!referral) throw new Error("Attributed purchase lacks its Referral.");
    lowerBound = new Date(
      Math.max(lowerBound.getTime(), referral.bindingOccurredAt.getTime()),
    );
  }
  const proofs = await tx
    .select()
    .from(schema.paidHistoryEvidence)
    .where(
      and(
        eq(schema.paidHistoryEvidence.projectId, rule.projectId),
        eq(schema.paidHistoryEvidence.participantId, participantId),
      ),
    )
    .orderBy(
      desc(schema.paidHistoryEvidence.verifiedAt),
      desc(schema.paidHistoryEvidence.id),
    );
  const superseded = new Set(
    proofs.flatMap((proof) =>
      proof.supersedesEvidenceId ? [proof.supersedesEvidenceId] : [],
    ),
  );
  // Every active complete assertion matters, even without an explicit
  // supersedes link. Do not hide contradictory new evidence behind the anchor
  // proof.
  const activeProofs = proofs.filter(
    (p) => p.complete && !superseded.has(p.id),
  );
  const candidates = activeProofs.filter(
    (p) => p.coveredFrom <= lowerBound && p.coveredThrough >= paidAt,
  );
  if (candidates.length === 0) return { pending: "paid_history_incomplete" };
  const from = new Date(
    Math.min(...activeProofs.map((p) => p.coveredFrom.getTime())),
  );
  const through = new Date(
    Math.max(...activeProofs.map((p) => p.coveredThrough.getTime())),
  );
  const namespaces = await tx
    .select({
      id: schema.paidHistoryNamespace.sourceNamespaceId,
      evidenceId: schema.paidHistoryNamespace.evidenceId,
    })
    .from(schema.paidHistoryNamespace)
    .where(
      and(
        eq(schema.paidHistoryNamespace.projectId, rule.projectId),
        inArray(
          schema.paidHistoryNamespace.evidenceId,
          activeProofs.map((p) => p.id),
        ),
      ),
    );
  const allPurchases = await tx
    .select({
      purchase: schema.purchase,
      decision: schema.conversionAttribution,
    })
    .from(schema.purchase)
    .leftJoin(
      schema.conversionAttribution,
      and(
        eq(schema.conversionAttribution.projectId, schema.purchase.projectId),
        eq(schema.conversionAttribution.eventId, schema.purchase.eventId),
      ),
    )
    .where(
      and(
        eq(schema.purchase.projectId, rule.projectId),
        eq(schema.purchase.participantId, participantId),
        gte(schema.purchase.paidAt, from),
        lte(schema.purchase.paidAt, through),
      ),
    );
  const sources = new Map<string, Set<string>>();
  for (const n of namespaces)
    sources.set(
      n.evidenceId,
      (sources.get(n.evidenceId) ?? new Set()).add(n.id),
    );
  const covers = (proofId: string, sourceId: string) =>
    sources.get(proofId)?.has(sourceId) ?? false;
  // Each proof is reconciled with the purchases of its window in the sources
  // that it covers; a purchase of another source is outside the proof.
  // A key names a purchase by its resource, so the same
  // resource in two covered sources is two purchases, and a manifest that
  // lists it once does not match.
  for (const assertion of activeProofs) {
    const manifest = assertion.purchaseKeys
      .map((p) => key(p.resourceType, p.externalResourceId))
      .sort();
    const known = allPurchases
      .filter(
        ({ purchase: p }) =>
          p.paidAt >= assertion.coveredFrom &&
          p.paidAt <= assertion.coveredThrough &&
          covers(assertion.id, p.sourceNamespaceId),
      )
      .map(({ purchase: p }) => key(p.resourceType, p.externalResourceId))
      .sort();
    if (JSON.stringify(manifest) !== JSON.stringify(known))
      return { pending: "paid_history_requires_reconciliation" };
  }
  // A purchase before the lower bound, decided or not, is not a candidate.
  const anchorCandidates = (p: (typeof candidates)[number]) =>
    allPurchases.filter(
      ({ purchase }) =>
        purchase.paidAt >= lowerBound && purchase.paidAt <= p.coveredThrough,
    );
  // The newest usable proof covers the lower bound through the evaluated
  // purchase, and the sources of every purchase that can be the anchor.
  const proof = candidates.find((p) =>
    anchorCandidates(p).every(({ purchase }) =>
      covers(p.id, purchase.sourceNamespaceId),
    ),
  );
  if (!proof) return { pending: "paid_history_incomplete" };
  const purchases = anchorCandidates(proof);
  purchases.sort(
    (a, b) =>
      a.purchase.paidAt.getTime() - b.purchase.paidAt.getTime() ||
      binaryCompare(
        a.purchase.sourceNamespaceId,
        b.purchase.sourceNamespaceId,
      ) ||
      binaryCompare(a.purchase.resourceType, b.purchase.resourceType) ||
      binaryCompare(
        a.purchase.externalResourceId,
        b.purchase.externalResourceId,
      ),
  );
  let anchor: (typeof purchases)[number] | undefined;
  let anchorTerms: Terms | undefined;
  for (const candidate of purchases) {
    // A subject rule anchors on any purchase; a referral rule on an attributed
    // one of its Program, and any unresolved candidate could precede it.
    if (!subject) {
      if (!candidate.decision)
        return { pending: "historical_attribution_pending" };
      if (
        candidate.decision.outcome !== "attributed" ||
        candidate.decision.programId !== rule.programId
      )
        continue;
    }
    const terms = historicalTerms(versions, candidate.purchase.paidAt);
    // A Referral is unique per referee; every attributed decision's composite
    // FK points to that immutable source, including Subscription origins.
    if (qualify(terms, candidate.purchase).reason) continue;
    if (!anchor) {
      anchor = candidate;
      anchorTerms = terms;
    }
  }
  if (!anchor || !anchorTerms) return { pending: "paid_anchor_unresolved" };
  const [finalized] = await tx
    .update(schema.benefitAllowance)
    .set({
      anchorState: "finalized",
      anchorEventId: anchor.purchase.eventId,
      anchorAt: anchor.purchase.paidAt,
      anchorBasis: "purchase",
      anchorHistoryEvidenceId: proof.id,
      anchorEvidence: {
        historyEvidenceId: proof.id,
        termsVersionId: anchorTerms.id,
        conversionAttributionId: subject ? null : anchor.decision!.id,
        purchaseKey: {
          sourceNamespaceId: anchor.purchase.sourceNamespaceId,
          resourceType: anchor.purchase.resourceType,
          externalResourceId: anchor.purchase.externalResourceId,
        },
      },
    })
    .where(eq(schema.benefitAllowance.id, allowanceId))
    .returning();
  if (!finalized) throw new Error("Allowance update returned no row.");
  return { allowance: finalized };
}
