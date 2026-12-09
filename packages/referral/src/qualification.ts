import { schema } from "@refref/coredb";
import { calculateBenefit } from "./calculations.js";

export type Terms = typeof schema.rewardTermsVersion.$inferSelect;
export type Rule = typeof schema.benefitRule.$inferSelect;
export type Purchase = typeof schema.purchase.$inferSelect;

/**
 * Terms version 1 takes effect at the rule's `initialEffectiveAt`, and callers
 * read only facts at or after it, so a version always covers `occurredAt`.
 */
export function historicalTerms(versions: Terms[], occurredAt: Date): Terms {
  const terms = versions.find((version) => version.effectiveAt <= occurredAt);
  if (!terms) throw new Error("No terms version covers the fact.");
  return terms;
}

/**
 * Anchor qualification deliberately excludes duration, prior claims and
 * refunds. Binding alone decides self-referral, so a Referral
 * has a referrer that is not its referee and nothing here checks it again.
 */
export function qualify(terms: Terms, purchase?: Purchase) {
  const benefit = calculateBenefit(terms, purchase);
  const reason = !terms.enabled
    ? "terms_disabled"
    : purchase && purchase.commissionableAmountMinor <= 0n
      ? "nonpositive_revenue"
      : !benefit.supported
        ? benefit.reason
        : null;
  return { reason, benefit };
}
