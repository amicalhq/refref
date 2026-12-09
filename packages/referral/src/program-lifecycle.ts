import { schema } from "@refref/coredb";
import {
  hasReferrers,
  programTransitions,
  type ProgramReadinessProblem,
  type ProgramStatus,
  type ProgramTransition,
} from "@refref/types";
import { and, desc, eq } from "drizzle-orm";
import { authorize, programScopeSchema } from "./management.js";
import { serverNow } from "./programs.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";

type ProgramRow = typeof schema.program.$inferSelect;

type Check<Code> = { code: Code; message: string };

/**
 * Refuses a write to an ended Program: an ended Program is read-only.
 * Rule, terms, and settings changes call it with the Program they change.
 */
export function refuseEndedProgram(program: Pick<ProgramRow, "status">) {
  if (program.status === "ended")
    fail("conflict", "The Program has ended, so it cannot change.");
}

/** The latest terms version of each rule of the Program. */
async function latestTerms(
  tx: Transaction,
  projectId: string,
  programId: string,
) {
  const terms = schema.rewardTermsVersion;
  return tx
    .selectDistinctOn([terms.ruleId], {
      ruleId: terms.ruleId,
      beneficiaryRole: terms.beneficiaryRole,
      benefitKind: terms.benefitKind,
      enabled: terms.enabled,
    })
    .from(terms)
    .where(and(eq(terms.projectId, projectId), eq(terms.programId, programId)))
    .orderBy(terms.ruleId, desc(terms.version));
}

/**
 * The checks of publication. A `problem` blocks Go live. The same checks run
 * in `transitionInTransaction`, so the server refuses a Program that is not
 * ready whatever the caller showed.
 */
async function programReadiness(tx: Transaction, program: ProgramRow) {
  const problems: Check<ProgramReadinessProblem>[] = [];
  const enabled = (await latestTerms(tx, program.projectId, program.id)).filter(
    (terms) => terms.enabled,
  );
  if (enabled.length === 0)
    problems.push({
      code: "no_enabled_rule",
      message: "Add a reward rule with enabled terms.",
    });
  else if (
    hasReferrers(program.kind) &&
    !enabled.some((terms) => terms.beneficiaryRole === "referrer")
  )
    problems.push({
      code: "no_referrer_rule",
      message: "Add a reward for referrers.",
    });
  return { ready: problems.length === 0, problems };
}

/** The Program of the Project, or `not_found`; `lock` takes it `FOR UPDATE`. */
async function readProgram(
  tx: Transaction,
  projectId: string,
  programId: string,
  lock = false,
) {
  const query = tx
    .select()
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, projectId),
        eq(schema.program.id, programId),
      ),
    );
  const [program] = lock ? await query.for("update") : await query;
  if (!program) fail("not_found", "Program not found.");
  return program;
}

const statusLabels: Record<ProgramStatus, string> = {
  draft: "a draft",
  active: "live",
  paused: "paused",
  ended: "ended",
};

/**
 * Moves a Program through its lifecycle. Publication checks readiness
 * and sets `startDate`; End sets `endDate`, after which nothing new happens.
 * The Program row lock (`FOR UPDATE`) serializes transitions with each other
 * and with new enrollments, which read the Program `FOR SHARE`.
 */
async function transitionInTransaction(
  tx: Transaction,
  body: { projectId: string; programId: string },
  action: ProgramTransition,
) {
  const program = await readProgram(tx, body.projectId, body.programId, true);
  const { from, to } = programTransitions[action];
  if (!(from as readonly ProgramStatus[]).includes(program.status))
    fail(
      "conflict",
      `The Program is ${statusLabels[program.status]}, so it cannot ${action}.`,
    );
  if (action === "publish") {
    const readiness = await programReadiness(tx, program);
    if (!readiness.ready)
      fail(
        "conflict",
        `The Program is not ready to go live: ${readiness.problems.map((problem) => problem.message).join(" ")}`,
        readiness.problems.map((problem) => ({
          path: problem.code,
          message: problem.message,
        })),
      );
  }
  const now = await serverNow(tx);
  const [row] = await tx
    .update(schema.program)
    .set({
      status: to,
      ...(action === "publish" && { startDate: now, endDate: null }),
      ...(action === "end" && { endDate: now }),
      updatedAt: now,
    })
    .where(
      and(
        eq(schema.program.projectId, program.projectId),
        eq(schema.program.id, program.id),
      ),
    )
    .returning();
  if (!row) throw new Error("Program update returned no row.");
  return row;
}

const transition =
  (action: ProgramTransition) => (principal: Principal, input: unknown) =>
    operation(programScopeSchema, principal, input, async (tx, body) => {
      // A management write: an owner or an admin of the Workspace, or a key.
      await authorize(tx, principal, true);
      return transitionInTransaction(tx, body, action);
    });

/** `program.publish` and `POST /v1/programs/:id/publish`: Go live. */
export const publishProgram = transition("publish");
/** `program.pause`: no new referrals; earlier referrals keep earning. */
export const pauseProgram = transition("pause");
/** `program.resume`: a paused Program is live again. */
export const resumeProgram = transition("resume");
/** `program.end`: final; earned Rewards are kept and still delivered. */
export const endProgram = transition("end");

/** `program.readiness`: the checks of Go live for any member. */
export function getProgramReadiness(principal: Principal, input: unknown) {
  return operation(programScopeSchema, principal, input, async (tx, body) => {
    await authorize(tx, principal);
    const program = await readProgram(tx, body.projectId, body.programId);
    return {
      programId: program.id,
      status: program.status,
      ...(await programReadiness(tx, program)),
    };
  });
}
