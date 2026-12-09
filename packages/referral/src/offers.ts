import { schema } from "@refref/coredb";
import type { BeneficiaryRole } from "@refref/types";
import { and, asc, desc, eq, lte, or } from "drizzle-orm";
import type { Transaction } from "./service.js";

/**
 * The terms in force of each Program for one beneficiary role, by Program
 * ID: for each rule of the role, its newest version that took effect, when
 * that version is enabled. Only the offer: no rule name, author, change
 * note, or ID. Widget init reads both the `referrer` and the `referee`
 * terms.
 */
export async function programTerms(
  tx: Transaction,
  programs: { id: string; projectId: string }[],
  now: Date,
  role: BeneficiaryRole,
) {
  const rule = schema.benefitRule;
  const terms = schema.rewardTermsVersion;
  const unit = schema.customUnit;
  // DISTINCT ON keeps the first row of each rule in the order: its newest
  // version that took effect.
  const rows =
    programs.length === 0
      ? []
      : await tx
          .selectDistinctOn([rule.createdAt, rule.id], {
            programId: terms.programId,
            enabled: terms.enabled,
            eventType: rule.eventType,
            purpose: rule.purpose,
            benefitKind: terms.benefitKind,
            calculation: terms.calculation,
            fixedAmountMinor: terms.fixedAmountMinor,
            rateBps: terms.rateBps,
            currency: terms.currency,
            currencyExponent: terms.currencyExponent,
            durationMode: terms.durationMode,
            durationMonths: terms.durationMonths,
            quantity: terms.quantity,
            unit: { name: unit.name, namePlural: unit.namePlural },
            maxRewardsPerBeneficiary: terms.maxRewardsPerBeneficiary,
          })
          .from(terms)
          .innerJoin(
            rule,
            and(eq(rule.projectId, terms.projectId), eq(rule.id, terms.ruleId)),
          )
          .leftJoin(
            unit,
            and(
              eq(unit.projectId, terms.projectId),
              eq(unit.id, terms.customUnitId),
            ),
          )
          .where(
            and(
              or(
                ...programs.map((program) =>
                  and(
                    eq(terms.projectId, program.projectId),
                    eq(terms.programId, program.id),
                  ),
                ),
              ),
              eq(terms.beneficiaryRole, role),
              lte(terms.effectiveAt, now),
            ),
          )
          .orderBy(asc(rule.createdAt), asc(rule.id), desc(terms.effectiveAt));
  // A disabled newest version hides the rule.
  const offers = rows
    .filter((row) => row.enabled)
    .map(({ programId, enabled: _enabled, ...offer }) => ({
      programId,
      offer: {
        ...offer,
        fixedAmountMinor: offer.fixedAmountMinor?.toString() ?? null,
      },
    }));
  const byProgram = new Map<string, (typeof offers)[number]["offer"][]>();
  for (const { programId, offer } of offers) {
    const list = byProgram.get(programId);
    if (list) list.push(offer);
    else byProgram.set(programId, [offer]);
  }
  return byProgram;
}
