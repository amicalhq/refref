import { consoleContracts } from "@refref/api-contracts/apps/v1";
import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { and, asc, desc, eq } from "drizzle-orm";
import { serverNow } from "./programs.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";

/*
 * Duplicate Program. The copy is a new draft Program of the same kind with
 * the configuration of the source: its config, each benefit rule with its
 * current terms as version 1, and the delivery settings. No participant,
 * enrollment, code, link, evaluation, or Reward goes with it. One
 * transaction.
 */

const duplicateSchema = consoleContracts["program.duplicate"].request
  .omit({ id: true })
  .safeExtend({
    projectId: referralIdentifierSchema,
    programId: referralIdentifierSchema,
  });

const copyName = (name: string) => {
  const suffix = " (copy)";
  return `${name.slice(0, 100 - suffix.length)}${suffix}`;
};

/** A row without its identity and times, to insert as a new row. */
const copyOf = <Row extends { id: string; createdAt: Date; updatedAt: Date }>({
  id: _id,
  createdAt: _createdAt,
  updatedAt: _updatedAt,
  ...values
}: Row) => values;

/** The newest terms version of each rule. */
async function currentTerms(
  tx: Transaction,
  projectId: string,
  programId: string,
) {
  const terms = schema.rewardTermsVersion;
  return tx
    .selectDistinctOn([terms.ruleId])
    .from(terms)
    .where(and(eq(terms.projectId, projectId), eq(terms.programId, programId)))
    .orderBy(terms.ruleId, desc(terms.version));
}

export function duplicateProgram(principal: Principal, input: unknown) {
  return operation(duplicateSchema, principal, input, async (tx, body) => {
    const { projectId } = body;
    // Rule creation locks the Project first (see createProgramInTransaction).
    await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, projectId))
      .for("update");
    const [source] = await tx
      .select()
      .from(schema.program)
      .where(
        and(
          eq(schema.program.projectId, projectId),
          eq(schema.program.id, body.programId),
        ),
      );
    if (!source) fail("not_found", "Program not found.");
    const now = await serverNow(tx);
    const author = principalRef(principal);
    const [program] = await tx
      .insert(schema.program)
      .values({
        projectId,
        kind: source.kind,
        name: body.name ?? copyName(source.name),
        status: "draft",
        config: source.config,
      })
      .returning();
    if (!program) throw new Error("Program insert returned no row.");

    const rules = await tx
      .select()
      .from(schema.benefitRule)
      .where(
        and(
          eq(schema.benefitRule.projectId, projectId),
          eq(schema.benefitRule.programId, source.id),
        ),
      )
      .orderBy(asc(schema.benefitRule.createdAt), asc(schema.benefitRule.id));
    const termsOf = Map.groupBy(
      await currentTerms(tx, projectId, source.id),
      (version) => version.ruleId,
    );
    for (const rule of rules) {
      const [copy] = await tx
        .insert(schema.benefitRule)
        .values({
          projectId,
          programId: program.id,
          programKind: program.kind,
          eventType: rule.eventType,
          beneficiaryRole: rule.beneficiaryRole,
          purpose: rule.purpose,
          name: rule.name,
          initialEffectiveAt: now,
        })
        .returning({ id: schema.benefitRule.id });
      if (!copy) throw new Error("Benefit rule insert returned no row.");
      for (const version of termsOf.get(rule.id) ?? [])
        await tx.insert(schema.rewardTermsVersion).values({
          ...copyOf(version),
          programId: program.id,
          ruleId: copy.id,
          version: 1,
          publishedAt: now,
          effectiveAt: now,
          author,
          changeNote: `Copied from ${source.name}.`,
        });
    }

    const [settings] = await tx
      .select()
      .from(schema.programDeliverySettings)
      .where(
        and(
          eq(schema.programDeliverySettings.projectId, projectId),
          eq(schema.programDeliverySettings.programId, source.id),
        ),
      );
    if (settings)
      await tx
        .insert(schema.programDeliverySettings)
        .values({ ...copyOf(settings), programId: program.id });
    return program;
  });
}
