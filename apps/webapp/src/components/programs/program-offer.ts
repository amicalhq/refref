import { useQueries } from "@tanstack/react-query";
import type { ProgramOffer, WidgetOffer } from "@refref/api-contracts/v1";
import {
  consoleQuery,
  useConsoleQuery,
  useUrlWorkspaceId,
} from "../../lib/console";
import { termsInput, type RewardTerms } from "./program-model";
import type { RuleDraft } from "./template-model";

/**
 * The offer of a Program as the Widget gets it at init: for
 * each rule, its newest version that took effect, when that version is
 * enabled, split by the side that it credits. The Widget editor shows the
 * headline and launcher text that the offer gives, and previews the steps.
 */

interface RuleIdentity {
  eventType: string;
  purpose: "primary" | "bonus";
  beneficiaryRole: string;
}

/** The terms of a rule as the offer carries them. */
const offerOf = (
  rule: RuleIdentity,
  terms: Omit<ProgramOffer, "eventType" | "purpose">,
): ProgramOffer => ({
  eventType: rule.eventType,
  purpose: rule.purpose,
  ...terms,
});

/** Adds an offer to its side; a loyalty `subject` rule has no side. */
function add(offer: WidgetOffer, role: string, entry: ProgramOffer) {
  if (role === "referrer") offer.referrer.push(entry);
  if (role === "referee") offer.referee.push(entry);
}

/** The offer from the published terms of each rule, as of `now`. */
export function offerFromTerms(
  rules: (RuleIdentity & { id: string })[],
  termsOf: (ruleId: string) => RewardTerms[] | undefined,
  now: Date,
): WidgetOffer {
  const offer: WidgetOffer = { referrer: [], referee: [] };
  for (const rule of rules) {
    const [current] = (termsOf(rule.id) ?? [])
      .filter((terms) => terms.effectiveAt <= now)
      .sort((a, b) => b.effectiveAt.getTime() - a.effectiveAt.getTime());
    if (!current?.enabled) continue;
    add(
      offer,
      rule.beneficiaryRole,
      offerOf(rule, {
        benefitKind: current.benefitKind,
        calculation: current.calculation,
        fixedAmountMinor: current.fixedAmountMinor?.toString() ?? null,
        rateBps: current.rateBps,
        currency: current.currency,
        currencyExponent: current.currencyExponent,
        durationMode: current.durationMode,
        durationMonths: current.durationMonths,
        quantity: current.quantity,
        unit: current.unit && {
          name: current.unit.name,
          namePlural: current.unit.namePlural,
        },
        maxRewardsPerBeneficiary: current.maxRewardsPerBeneficiary,
      }),
    );
  }
  return offer;
}

/** A field of a draft's terms input, if it has that type. */
const field = <T>(
  input: Record<string, unknown>,
  key: string,
  check: (value: unknown) => value is T,
) => {
  const value = input[key];
  return check(value) ? value : null;
};
const isNumber = (value: unknown): value is number => typeof value === "number";
const isText = (value: unknown): value is string => typeof value === "string";

/**
 * The offer of the rule drafts of a new Program, before it is saved. A
 * draft that is off or not valid yet offers nothing.
 */
export function offerFromDrafts(rules: RuleDraft[]): WidgetOffer {
  const offer: WidgetOffer = { referrer: [], referee: [] };
  for (const { identity, draft } of rules) {
    const terms = termsInput(draft, "Preview");
    if (!("input" in terms) || !draft.enabled) continue;
    const { input } = terms;
    add(
      offer,
      identity.beneficiaryRole,
      offerOf(identity, {
        benefitKind: draft.benefitKind,
        calculation: input.calculation as ProgramOffer["calculation"],
        fixedAmountMinor: field(input, "fixedAmountMinor", isText),
        rateBps: field(input, "rateBps", isNumber),
        currency: field(input, "currency", isText),
        currencyExponent: field(input, "currencyExponent", isNumber),
        durationMode: draft.durationMode,
        durationMonths: field(input, "durationMonths", isNumber),
        quantity: field(input, "quantity", isNumber),
        unit: draft.customUnit && {
          name: draft.customUnit.name,
          namePlural: draft.customUnit.namePlural,
        },
        maxRewardsPerBeneficiary: field(
          input,
          "maxRewardsPerBeneficiary",
          isNumber,
        ),
      }),
    );
  }
  return offer;
}

/**
 * The offer of a saved Program: its rules and the versions of each rule.
 * Null until they load.
 */
export function useProgramOffer(projectId: string, programId: string) {
  const workspaceId = useUrlWorkspaceId();
  const rules = useConsoleQuery(
    "benefitRules.getByProgram",
    { programId },
    projectId,
  );
  const terms = useQueries({
    queries: (rules.data ?? []).map((rule) =>
      consoleQuery(
        workspaceId,
        "benefitRules.terms",
        { ruleId: rule.id },
        projectId,
      ),
    ),
  });
  if (!rules.data || terms.some((result) => !result.data)) return null;
  const byRule = new Map(
    rules.data.map((rule, index) => [rule.id, terms[index]?.data]),
  );
  return offerFromTerms(rules.data, (ruleId) => byRule.get(ruleId), new Date());
}
