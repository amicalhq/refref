import { schema } from "@refref/coredb";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  inArray,
  sql,
  type SQLWrapper,
} from "drizzle-orm";
import { z } from "zod";
import {
  brandConfigSchema,
  mergeWidgetConfig,
  widgetConfigPatchSchema,
  programConfigV1Schema,
  programKinds,
  programRoles,
  defaultWidgetConfig,
} from "@refref/types";
import { createBenefitRuleSchema } from "@refref/api-contracts/v1";
import {
  fail,
  fingerprint,
  operation,
  workspaceOperation,
  parse,
  principalProjects,
  type Principal,
  type Transaction,
} from "./service.js";
import { createBenefitRuleInTransaction } from "./terms.js";
import { refuseEndedProgram } from "./program-lifecycle.js";

const id = z.string().min(1).max(128);
const projectScopeSchema = z.strictObject({ projectId: id });
export const programScopeSchema = projectScopeSchema.extend({
  programId: id,
});
/** A benefit rule that a new Program creates with it. */
const bundledRuleSchema = z.strictObject({
  eventType: z.string(),
  beneficiaryRole: z.string(),
  purpose: z.string(),
  name: z.string(),
  terms: z.record(z.string(), z.unknown()),
});
export const createProgramSchema = projectScopeSchema
  .extend({
    name: z.string().trim().min(1).max(100),
    // What the Program is about; a referral Program by default.
    kind: z.enum(programKinds).default("referral"),
    landingPageUrl: brandConfigSchema.shape.landingPageUrl,
    // Optional parts of one bundled creation: the Widget settings that
    // differ from the defaults, enrollment at signup, and the benefit rules
    // with their first terms.
    widgetConfig: widgetConfigPatchSchema.optional(),
    enrollAtSignup: z.boolean().optional(),
    rules: z.array(bundledRuleSchema).max(20).optional(),
  })
  .superRefine((body, context) => {
    const primarySlots = new Set<string>();
    for (const [index, rule] of (body.rules ?? []).entries()) {
      // One primary rule per Event type and role.
      const slot = `${rule.eventType}/${rule.beneficiaryRole}`;
      if (rule.purpose === "primary" && primarySlots.has(slot))
        context.addIssue({
          code: "custom",
          path: ["rules", index, "purpose"],
          message: `Only one primary rule for ${slot}; make the others bonus rules.`,
        });
      if (rule.purpose === "primary") primarySlots.add(slot);
      // A rule of the Program's kind: a role of what the Program is about.
      if (
        !(programRoles[body.kind] as readonly string[]).includes(
          rule.beneficiaryRole,
        )
      )
        context.addIssue({
          code: "custom",
          path: ["rules", index, "beneficiaryRole"],
          message: `A ${body.kind} Program credits only ${programRoles[body.kind].join(" or ")}.`,
        });
      const parsed = createBenefitRuleSchema.safeParse({
        ...rule,
        projectId: body.projectId,
        programId: "prg_bundle",
      });
      for (const issue of parsed.error?.issues ?? [])
        context.addIssue({
          code: "custom",
          path: ["rules", index, ...issue.path],
          message: issue.message,
        });
    }
  });
/**
 * A change of a Program: the given fields only. Settings that the change
 * leaves out keep their current values.
 */
const programConfigPatchSchema = z.strictObject({
  schemaVersion: z.literal(1).optional(),
  brandConfig: brandConfigSchema.partial().optional(),
  widgetConfig: widgetConfigPatchSchema.optional(),
  enrollAtSignup: z.boolean().optional(),
});
export const patchProgramSchema = programScopeSchema
  .extend({
    name: z.string().trim().min(1).max(100).optional(),
    config: programConfigPatchSchema.optional(),
  })
  .refine((body) => body.name !== undefined || body.config !== undefined, {
    message: "Give a name or a config to change.",
  });

/**
 * The live Workspace role of a user principal: owner or admin for `admin`,
 * any member otherwise. The services check the membership here too, so that
 * no adapter can skip the Console authorization. An API key passes; its
 * adapter checks the permissions of the key.
 */
export async function authorize(
  tx: Transaction,
  principal: Principal,
  admin = false,
) {
  if (principal.kind === "api_key") return;
  if (principal.kind !== "user")
    fail("not_found", "Management access not found.");
  const [member] = await tx
    .select({ role: schema.workspaceMember.role })
    .from(schema.workspaceMember)
    .where(
      and(
        eq(schema.workspaceMember.workspaceId, principal.workspaceId),
        eq(schema.workspaceMember.userId, principal.id),
      ),
    );
  if (
    !member ||
    !["owner", "admin", ...(admin ? [] : ["member"])].includes(member.role)
  )
    fail("not_found", "Management access not found.");
}

/**
 * Checks the live Workspace role of a user principal before a catalog
 * operation: `admin` for a write.
 */
export function checkManagementAccess(principal: Principal, admin: boolean) {
  return workspaceOperation(z.unknown(), principal, undefined, (tx) =>
    authorize(tx, principal, admin),
  );
}

export const listProjectsSchema = z.strictObject({
  after: id.optional(),
  // A `/v1` query string sends the limit as text.
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export function listManagedProjects(principal: Principal, input: unknown) {
  return workspaceOperation(
    listProjectsSchema,
    principal,
    input,
    async (tx, body) => {
      await authorize(tx, principal);
      const projectIds = principalProjects(principal);
      const rows = await tx
        .select({
          id: schema.project.id,
          name: schema.project.name,
          slug: schema.project.slug,
          environment: schema.project.environment,
          url: schema.project.url,
          qualifyingEventTypes: schema.project.qualifyingEventTypes,
        })
        .from(schema.project)
        .where(
          and(
            eq(schema.project.workspaceId, principal.workspaceId),
            principal.kind === "api_key"
              ? eq(schema.project.environment, principal.environment)
              : undefined,
            projectIds
              ? inArray(schema.project.id, [...projectIds])
              : undefined,
            body.after ? gt(schema.project.id, body.after) : undefined,
          ),
        )
        .orderBy(asc(schema.project.id))
        .limit(body.limit + 1);
      const projects = rows.slice(0, body.limit);
      return {
        workspaceId: principal.workspaceId,
        environment:
          principal.kind === "api_key" ? principal.environment : null,
        projects,
        nextCursor: rows.length > body.limit ? projects.at(-1)?.id : null,
      };
    },
  );
}

async function programSnapshot(
  tx: Transaction,
  projectId: string,
  programId: string,
) {
  const [program] = await tx
    .select()
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, projectId),
        eq(schema.program.id, programId),
      ),
    )
    .for("update");
  if (!program) fail("not_found", "Program not found.");
  const rules = await tx
    .select()
    .from(schema.benefitRule)
    .where(
      and(
        eq(schema.benefitRule.projectId, projectId),
        eq(schema.benefitRule.programId, programId),
      ),
    )
    .orderBy(asc(schema.benefitRule.id));
  const terms = await tx
    .select({
      id: schema.rewardTermsVersion.id,
      ruleId: schema.rewardTermsVersion.ruleId,
      version: schema.rewardTermsVersion.version,
      benefitKind: schema.rewardTermsVersion.benefitKind,
      enabled: schema.rewardTermsVersion.enabled,
      calculation: schema.rewardTermsVersion.calculation,
      fixedAmountMinor: sql<
        string | null
      >`${schema.rewardTermsVersion.fixedAmountMinor}::text`,
      currency: schema.rewardTermsVersion.currency,
      currencyExponent: schema.rewardTermsVersion.currencyExponent,
      rateBps: schema.rewardTermsVersion.rateBps,
      durationMode: schema.rewardTermsVersion.durationMode,
      durationMonths: schema.rewardTermsVersion.durationMonths,
      // A custom reward and the cap of every kind.
      quantity: schema.rewardTermsVersion.quantity,
      unitKey: sql<
        string | null
      >`(SELECT key FROM custom_unit WHERE project_id = ${schema.rewardTermsVersion.projectId} AND id = ${schema.rewardTermsVersion.customUnitId})`,
      validityDays: schema.rewardTermsVersion.validityDays,
      maxRewardsPerBeneficiary:
        schema.rewardTermsVersion.maxRewardsPerBeneficiary,
      effectiveAt: schema.rewardTermsVersion.effectiveAt,
      refundPolicy: schema.rewardTermsVersion.refundPolicy,
      roundingPolicy: schema.rewardTermsVersion.roundingPolicy,
    })
    .from(schema.rewardTermsVersion)
    .where(
      and(
        eq(schema.rewardTermsVersion.projectId, projectId),
        eq(schema.rewardTermsVersion.programId, programId),
      ),
    )
    .orderBy(
      asc(schema.rewardTermsVersion.ruleId),
      desc(schema.rewardTermsVersion.version),
    );
  const [project] = await tx
    .select({ environment: schema.project.environment })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  if (!project) fail("not_found", "Project not found.");
  return { environment: project.environment, program, rules, terms };
}

export function inspectManagedProgram(principal: Principal, input: unknown) {
  return operation(programScopeSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal);
    const state = await programSnapshot(tx, body.projectId, body.programId);
    return {
      ...state,
      revision: fingerprint(state),
      evidence: "stored_configuration",
    };
  });
}
/** The config of a Program after a change of some of its settings. */
function mergedProgramConfig(
  current: unknown,
  patch: z.infer<typeof programConfigPatchSchema>,
) {
  const base = programConfigV1Schema.parse(current);
  return parse(programConfigV1Schema, {
    ...base,
    schemaVersion: 1,
    ...(patch.brandConfig && {
      brandConfig: { ...base.brandConfig, ...patch.brandConfig },
    }),
    ...(patch.widgetConfig && {
      widgetConfig: mergeWidgetConfig(base.widgetConfig, patch.widgetConfig),
    }),
    ...(patch.enrollAtSignup !== undefined && {
      enrollAtSignup: patch.enrollAtSignup,
    }),
  });
}

async function createProgramInTransaction(
  tx: Transaction,
  principal: Principal,
  body: z.infer<typeof createProgramSchema>,
) {
  const config = parse(programConfigV1Schema, {
    schemaVersion: 1,
    // The Widget uses the Project's brand unless its settings override the
    // color.
    widgetConfig: mergeWidgetConfig(
      defaultWidgetConfig,
      body.widgetConfig ?? {},
    ),
    brandConfig: { landingPageUrl: body.landingPageUrl },
    ...(body.enrollAtSignup !== undefined && {
      enrollAtSignup: body.enrollAtSignup,
    }),
  });
  // Rule creation locks the Project for update. Take that lock before the
  // insert, whose foreign key takes a key-share lock on the Project: two
  // creates that each held it and then asked to upgrade would deadlock.
  if (body.rules?.length)
    await tx
      .select({ id: schema.project.id })
      .from(schema.project)
      .where(eq(schema.project.id, body.projectId))
      .for("update");
  const [row] = await tx
    .insert(schema.program)
    .values({
      projectId: body.projectId,
      kind: body.kind,
      name: body.name,
      // A new Program is a draft until it is published.
      status: "draft",
      config,
    })
    .returning();
  if (!row) throw new Error("Program insert returned no row.");
  const rules = [];
  for (const rule of body.rules ?? [])
    rules.push(
      await createBenefitRuleInTransaction(
        tx,
        principal,
        createBenefitRuleSchema.parse({
          ...rule,
          projectId: body.projectId,
          programId: row.id,
        }),
      ),
    );
  return body.rules ? { ...row, rules } : row;
}
export function createManagedProgram(principal: Principal, input: unknown) {
  return operation(createProgramSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal, true);
    return createProgramInTransaction(tx, principal, body);
  });
}

const editProgramSchema = programScopeSchema.extend({
  name: z.string().trim().min(1).max(100).optional(),
  config: programConfigV1Schema.optional(),
});
async function updateProgramInTransaction(
  tx: Transaction,
  body: z.infer<typeof editProgramSchema>,
) {
  const [current] = await tx
    .select({ status: schema.program.status })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, body.projectId),
        eq(schema.program.id, body.programId),
      ),
    )
    .for("update");
  if (!current) fail("not_found", "Program not found.");
  refuseEndedProgram(current);
  const [row] = await tx
    .update(schema.program)
    .set({ name: body.name, config: body.config, updatedAt: new Date() })
    .where(
      and(
        eq(schema.program.projectId, body.projectId),
        eq(schema.program.id, body.programId),
      ),
    )
    .returning();
  if (!row) fail("not_found", "Program not found.");
  return row;
}
export function updateManagedProgram(principal: Principal, input: unknown) {
  return operation(editProgramSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal, true);
    return updateProgramInTransaction(tx, body);
  });
}

/**
 * `PATCH /v1/programs/:id`: changes the name or some settings of a Program.
 */
export function patchManagedProgram(principal: Principal, input: unknown) {
  return operation(patchProgramSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal, true);
    return patchProgramInTransaction(tx, body);
  });
}
async function patchProgramInTransaction(
  tx: Transaction,
  body: z.infer<typeof patchProgramSchema>,
) {
  const [program] = await tx
    .select({ config: schema.program.config })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, body.projectId),
        eq(schema.program.id, body.programId),
      ),
    )
    .for("update");
  if (!program) fail("not_found", "Program not found.");
  return updateProgramInTransaction(tx, {
    projectId: body.projectId,
    programId: body.programId,
    name: body.name,
    config: body.config
      ? mergedProgramConfig(program.config, body.config)
      : undefined,
  });
}

const diagnoseEventSchema = projectScopeSchema.extend({ eventId: id });
/** The length of a touch ID list in stored decision inputs (an int4), or null. */
const touchCount = (inputs: SQLWrapper, key: string) =>
  sql<number | null>`jsonb_array_length(${inputs} -> ${key})`;
/** Deliberately omit normalizedFacts, participant identities, raw errors and free-form metadata. */
export function diagnoseManagedEvent(principal: Principal, input: unknown) {
  return operation(diagnoseEventSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal);
    const e = schema.event;
    const [event] = await tx
      .select({
        id: e.id,
        type: e.type,
        occurredAt: e.occurredAt,
        receivedAt: e.receivedAt,
        processingState: e.processingState,
        processingReason: e.processingReason,
        attemptCount: e.attemptCount,
        nextAttemptAt: e.nextAttemptAt,
      })
      .from(e)
      .where(and(eq(e.projectId, body.projectId), eq(e.id, body.eventId)));
    if (!event)
      fail(
        "not_found",
        "Event not found. Check the Project and the intake receipt.",
      );
    const a = schema.conversionAttribution;
    const t = schema.touch;
    const decisions = await tx
      .select({
        id: a.id,
        outcome: a.outcome,
        reason: a.reason,
        method: a.method,
        programId: a.programId,
        referralId: a.referralId,
        evaluatedAt: a.evaluatedAt,
        // How many touches a touch comparison considered (`resolveBinding`);
        // null for a decision that compared no touches.
        candidate: touchCount(a.inputs, "candidateTouchIds"),
        eligible: touchCount(a.inputs, "eligibleTouchIds"),
        selfExcluded: touchCount(a.inputs, "selfExcludedTouchIds"),
        touchId: t.id,
        touchKind: t.kind,
        touchOccurredAt: t.occurredAt,
      })
      .from(a)
      .leftJoin(
        schema.referral,
        and(
          eq(schema.referral.projectId, a.projectId),
          eq(schema.referral.id, a.referralId),
        ),
      )
      .leftJoin(
        t,
        and(eq(t.projectId, a.projectId), eq(t.id, schema.referral.touchId)),
      )
      .where(and(eq(a.projectId, body.projectId), eq(a.eventId, body.eventId)));
    const attribution = decisions.map(
      ({
        candidate,
        eligible,
        selfExcluded,
        touchId,
        touchKind,
        touchOccurredAt,
        ...decision
      }) => ({
        ...decision,
        // The touch of the referral that the Event uses.
        touch:
          touchId && touchKind && touchOccurredAt
            ? { id: touchId, kind: touchKind, occurredAt: touchOccurredAt }
            : null,
        touchCounts:
          candidate === null
            ? null
            : {
                candidate,
                eligible: eligible ?? 0,
                selfExcluded: selfExcluded ?? 0,
              },
      }),
    );
    const r = schema.rewardEvaluation;
    const evaluations = await tx
      .select({
        id: r.id,
        programId: r.programId,
        ruleId: r.ruleId,
        termsVersionId: r.termsVersionId,
        outcome: r.outcome,
        reason: r.reason,
      })
      .from(r)
      .where(and(eq(r.projectId, body.projectId), eq(r.eventId, body.eventId)))
      .limit(100);
    return {
      evidence: "stored_event_and_accounting" as const,
      event,
      attribution,
      evaluations,
      evaluationsLimit: 100,
      limitations: [
        "A pending Event is not an unattributed outcome.",
        "Accounting does not prove delivery of funds or a discount.",
        "This inspection does not prove browser capture, installation, or an end-to-end journey.",
      ],
    };
  });
}
