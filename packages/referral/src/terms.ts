import { schema } from "@refref/coredb";
import { programRoles } from "@refref/types";
import {
  consoleContracts,
  renameBenefitRuleSchema,
} from "@refref/api-contracts/apps/v1";
import {
  createBenefitRuleSchema,
  type RewardTermsInput,
} from "@refref/api-contracts/v1";
import { referralIdentifierSchema } from "@refref/types";
import { and, desc, eq, sql } from "drizzle-orm";
import { serverNow } from "./programs.js";
import {
  fail,
  operation,
  parse,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";
import { refuseEndedProgram } from "./program-lifecycle.js";

/** A rule credits only a role of what its Program is about. */
function validateBenefitRuleRole(
  kind: typeof schema.program.$inferSelect.kind,
  role: typeof schema.benefitRule.$inferSelect.beneficiaryRole,
) {
  const roles = programRoles[kind];
  if (!roles.includes(role))
    fail(
      "invalid",
      `A ${kind} Program admits only the ${roles.join(" and ")} role.`,
    );
}

/** Validates a terms version against its immutable rule before the write. */
function validateRewardTermsForRule(
  rule: typeof schema.benefitRule.$inferSelect,
  terms: RewardTermsInput,
) {
  // Reuse the complete rule contract when validating a version against its
  // immutable rule.
  parse(createBenefitRuleSchema, {
    projectId: rule.projectId,
    programId: rule.programId,
    eventType: rule.eventType,
    beneficiaryRole: rule.beneficiaryRole,
    purpose: rule.purpose,
    name: rule.name,
    terms,
  });
}

/**
 * The ID of the Project's custom unit with `key`, for new terms. Terms name a
 * unit by its key. An archived unit takes no new rule, but a rule that already
 * uses it can still publish terms with it, for example to disable itself.
 */
async function usableCustomUnit(
  tx: Transaction,
  projectId: string,
  key: string,
  ruleId?: string,
) {
  const [unit] = await tx
    .select({
      id: schema.customUnit.id,
      archivedAt: schema.customUnit.archivedAt,
    })
    .from(schema.customUnit)
    .where(
      and(
        eq(schema.customUnit.projectId, projectId),
        eq(schema.customUnit.key, key),
      ),
    )
    .for("share");
  if (!unit)
    fail(
      "invalid",
      `The Project has no custom unit "${key}". Create the custom unit first.`,
    );
  if (unit.archivedAt && !(ruleId && (await ruleUsesUnit(tx, ruleId, unit.id))))
    fail("invalid", `The custom unit "${key}" is archived.`);
  return unit.id;
}

async function ruleUsesUnit(tx: Transaction, ruleId: string, unitId: string) {
  const [used] = await tx
    .select({ id: schema.rewardTermsVersion.id })
    .from(schema.rewardTermsVersion)
    .where(
      and(
        eq(schema.rewardTermsVersion.ruleId, ruleId),
        eq(schema.rewardTermsVersion.customUnitId, unitId),
      ),
    )
    .limit(1);
  return used !== undefined;
}

async function insertTerms(
  tx: Transaction,
  principal: Principal,
  rule: typeof schema.benefitRule.$inferSelect,
  terms: RewardTermsInput,
  publishedAt: Date,
  version: number,
) {
  validateRewardTermsForRule(rule, terms);
  const customUnitId =
    terms.calculation === "fixed_quantity"
      ? await usableCustomUnit(tx, rule.projectId, terms.unitKey, rule.id)
      : null;
  const [created] = await tx
    .insert(schema.rewardTermsVersion)
    .values({
      projectId: rule.projectId,
      programId: rule.programId,
      ruleId: rule.id,
      beneficiaryRole: rule.beneficiaryRole,
      benefitKind: terms.benefitKind,
      version,
      publishedAt,
      // Terms take effect at publication.
      effectiveAt: publishedAt,
      enabled: terms.enabled,
      calculation: terms.calculation,
      fixedAmountMinor:
        terms.calculation === "fixed" ? BigInt(terms.fixedAmountMinor) : null,
      currency: terms.calculation === "fixed" ? terms.currency : null,
      currencyExponent:
        terms.calculation === "fixed" ? terms.currencyExponent : null,
      rateBps:
        terms.calculation === "percentage" ||
        terms.calculation === "percentage_discount"
          ? terms.rateBps
          : null,
      durationMode: terms.durationMode,
      durationMonths: terms.durationMonths ?? null,
      customUnitId,
      quantity: terms.calculation === "fixed_quantity" ? terms.quantity : null,
      validityDays:
        terms.calculation === "fixed_quantity"
          ? (terms.validityDays ?? null)
          : null,
      maxRewardsPerBeneficiary: terms.maxRewardsPerBeneficiary ?? null,
      roundingPolicy: terms.roundingPolicy,
      refundPolicy: terms.refundPolicy,
      author: principalRef(principal),
      changeNote: terms.changeNote,
    })
    .returning();
  if (!created) throw new Error("Reward terms insert returned no row.");
  return {
    ruleId: created.ruleId,
    termsVersionId: created.id,
    version: created.version,
    publishedAt: created.publishedAt.toISOString(),
    effectiveAt: created.effectiveAt.toISOString(),
  };
}

export async function createBenefitRuleInTransaction(
  tx: Transaction,
  principal: Principal,
  body: ReturnType<typeof createBenefitRuleSchema.parse>,
) {
  // Project serializes rule creation with discovery of rules for an earning
  // decision.
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, body.projectId))
    .for("update");
  const [program] = await tx
    .select({
      id: schema.program.id,
      kind: schema.program.kind,
      status: schema.program.status,
    })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, body.projectId),
        eq(schema.program.id, body.programId),
      ),
    );
  if (!program) fail("not_found", "Program not found.");
  refuseEndedProgram(program);
  // What the Program is about decides its roles.
  validateBenefitRuleRole(program.kind, body.beneficiaryRole);
  const publishedAt = await serverNow(tx);
  // A second primary rule in the slot fails benefit_rule_primary_slot
  // (conflict).
  const [rule] = await tx
    .insert(schema.benefitRule)
    .values({
      projectId: body.projectId,
      programId: body.programId,
      programKind: program.kind,
      eventType: body.eventType,
      beneficiaryRole: body.beneficiaryRole,
      purpose: body.purpose,
      name: body.name,
      initialEffectiveAt: publishedAt,
    })
    .returning();
  if (!rule) throw new Error("Benefit rule insert returned no row.");
  return insertTerms(tx, principal, rule, body.terms, publishedAt, 1);
}

export function createBenefitRule(principal: Principal, input: unknown) {
  return operation(createBenefitRuleSchema, principal, input, (tx, body) =>
    createBenefitRuleInTransaction(tx, principal, body),
  );
}

const publishTermsSchema = consoleContracts[
  "benefitRules.publishTerms"
].request.safeExtend({ projectId: referralIdentifierSchema });

async function publishRewardTermsInTransaction(
  tx: Transaction,
  principal: Principal,
  body: ReturnType<typeof publishTermsSchema.parse>,
) {
  const [rule] = await tx
    .select()
    .from(schema.benefitRule)
    .where(
      and(
        eq(schema.benefitRule.projectId, body.projectId),
        eq(schema.benefitRule.id, body.ruleId),
      ),
    )
    .for("update");
  if (!rule) fail("not_found", "Benefit rule not found.");
  const [program] = await tx
    .select({ status: schema.program.status })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, body.projectId),
        eq(schema.program.id, rule.programId),
      ),
    );
  if (program) refuseEndedProgram(program);
  const [latest] = await tx
    .select({
      version: schema.rewardTermsVersion.version,
      effectiveAt: schema.rewardTermsVersion.effectiveAt,
    })
    .from(schema.rewardTermsVersion)
    .where(
      and(
        eq(schema.rewardTermsVersion.projectId, body.projectId),
        eq(schema.rewardTermsVersion.ruleId, rule.id),
      ),
    )
    .orderBy(desc(schema.rewardTermsVersion.version))
    .limit(1);
  // Under the rule lock, each version takes effect strictly after the one
  // before it, also within one millisecond (reward_terms_effective_unique).
  const now = await serverNow(tx);
  const publishedAt =
    latest && latest.effectiveAt >= now
      ? new Date(latest.effectiveAt.getTime() + 1)
      : now;
  return insertTerms(
    tx,
    principal,
    rule,
    body.terms,
    publishedAt,
    (latest?.version ?? 0) + 1,
  );
}

export function publishRewardTerms(principal: Principal, input: unknown) {
  return operation(publishTermsSchema, principal, input, (tx, body) =>
    publishRewardTermsInTransaction(tx, principal, body),
  );
}

/** Changes the operator label of a rule. Its identity and terms stay the same. */
export function renameBenefitRule(principal: Principal, input: unknown) {
  return operation(
    renameBenefitRuleSchema,
    principal,
    input,
    async (tx, body) => {
      const [rule] = await tx
        .update(schema.benefitRule)
        .set({ name: body.name, updatedAt: sql`now()` })
        .where(
          and(
            eq(schema.benefitRule.projectId, body.projectId),
            eq(schema.benefitRule.id, body.ruleId),
          ),
        )
        .returning({
          ruleId: schema.benefitRule.id,
          name: schema.benefitRule.name,
        });
      if (!rule) fail("not_found", "Benefit rule not found.");
      return rule;
    },
  );
}
