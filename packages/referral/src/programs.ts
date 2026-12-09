import { randomBytes, randomInt } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { schema } from "@refref/coredb";
import {
  defaultWorkspaceName,
  hasReferrers,
  landingPageOf,
  referralIdentifierSchema,
  referralInstantSchema,
  referralSlugSchema,
  refCodeLength,
} from "@refref/types";
import { consoleContracts } from "@refref/api-contracts/apps/v1";
import {
  createReferralCodeSchema,
  createReferralLinkSchema,
  endEnrollmentSchema,
  enrollParticipantSchema,
  type ParticipantRef,
} from "@refref/api-contracts/v1";
import { and, desc, eq, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { z } from "zod";
import { ensureParticipants, lockProgramParticipant } from "./participants.js";
import { checkedDestination } from "./link-destinations.js";
import {
  fail,
  operation,
  workspaceOperation,
  parse,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";

const id = referralIdentifierSchema;
/** The Console requests by RefRef IDs, with the Project that they name. */
const enrollByIdSchema = consoleContracts[
  "referrers.enrollById"
].request.safeExtend({ projectId: id });
const createRefCodeByIdSchema = consoleContracts[
  "referrers.createRefCode"
].request.safeExtend({ projectId: id });
const createLinkByIdSchema = consoleContracts[
  "referrers.createLink"
].request.safeExtend({ projectId: id });
// The policy input contract; index.ts exports it for the API. The enrollment,
// code, and link contracts are in @refref/api-contracts/v1.
export const publishAttributionPolicySchema = z.strictObject({
  projectId: id,
  effectiveAt: referralInstantSchema.optional(),
  windowDays: z.literal(90).default(90),
  refereeMustBeNew: z.boolean().default(false),
  changeNote: z.string().min(1).max(2000).regex(/\S/, "Invalid input"),
});
// No input sets the Project Workspace or slug.
const projectSchema = consoleContracts["project.create"].request;
/** The Project fields: its name, and optionally its URL and logo. */
type ProjectFields = z.output<typeof projectSchema>;

const slugCharacters = "abcdefghijklmnopqrstuvwxyz0123456789";
/** `length` random lowercase letters and digits. */
const randomSlugPart = (length: number) =>
  Array.from({ length }, () =>
    slugCharacters.charAt(randomInt(slugCharacters.length)),
  ).join("");
/** 7 random lowercase letters and digits, in the referral link slug format. */
const projectSlug = () => referralSlugSchema.parse(randomSlugPart(7));
/**
 * A new referral code: 10 random lowercase letters and digits, about 52 bits.
 * The code is public, but a guess must not hit a referrer's code, and at a
 * billion codes about one guess in 3.7 million does.
 */
export const newRefCode = () => randomSlugPart(refCodeLength);
/** How many new codes `participantRefCode` tries before it fails. */
const refCodeAttempts = 5;

/** Read the database clock after obtaining the operation's serialization locks. */
export async function serverNow(tx: Pick<Transaction, "execute">) {
  const [clock] = await tx.execute<{ now: string }>(
    sql`SELECT date_trunc('milliseconds', clock_timestamp())::text AS now`,
  );
  if (!clock) throw new Error("Database clock returned no row.");
  return new Date(clock.now);
}

/** The half-open interval `[startsAt, endsAt)` of an enrollment contains `at`. */
export const enrollmentContains = (at: Date) =>
  and(
    lte(schema.programEnrollment.startsAt, at),
    or(
      isNull(schema.programEnrollment.endsAt),
      gt(schema.programEnrollment.endsAt, at),
    ),
  );

/** An active Program whose optional start and end include `at`. */
export const programActiveAt = (
  program: Pick<
    typeof schema.program.$inferSelect,
    "status" | "startDate" | "endDate"
  >,
  at: Date,
) =>
  program.status === "active" &&
  !(program.startDate && program.startDate > at) &&
  !(program.endDate && program.endDate <= at);

/**
 * The HTTP(S) landing page of the Program (the URL rule of the Console
 * landing page input), or undefined. Capture rejects every arrival of a
 * Program without one.
 */
export function programLandingPage(
  program: typeof schema.program.$inferSelect,
) {
  return landingPageOf(program.config);
}

function enrollmentResult(row: typeof schema.programEnrollment.$inferSelect) {
  return {
    enrollmentId: row.id,
    participantId: row.participantId,
    programId: row.programId,
    startsAt: row.startsAt.toISOString(),
    endsAt: row.endsAt?.toISOString() ?? null,
  };
}

/**
 * Lock order rules R1 and R2 (README): resolves the participant that the
 * tenant names, or creates it with the provenance of `operation`, before any
 * row lock. Then it takes the Program write lock of the participant.
 */
async function lockNamedParticipant(
  tx: Transaction,
  principal: Principal,
  projectId: string,
  operation: string,
  ref: ParticipantRef,
) {
  const [named] = await ensureParticipants(
    tx,
    principal,
    projectId,
    operation,
    [ref],
  );
  return lockProgramParticipant(tx, projectId, named.id);
}

/** The id, kind, and status of a Program of the Project, or undefined. */
export async function findProgram(
  tx: Transaction,
  projectId: string,
  programId: string,
) {
  const [program] = await tx
    .select({
      id: schema.program.id,
      kind: schema.program.kind,
      status: schema.program.status,
    })
    .from(schema.program)
    .where(
      and(
        eq(schema.program.projectId, projectId),
        eq(schema.program.id, programId),
      ),
    );
  return program;
}

/**
 * The open enrollments of the participant, each with its Program, in one
 * read; with `at`, only those that started at or before `at`. A participant
 * has at most one open enrollment in each Program.
 */
export async function openEnrollments(
  tx: Transaction,
  projectId: string,
  participantId: string,
  at?: Date,
) {
  return tx
    .select({ enrollment: schema.programEnrollment, program: schema.program })
    .from(schema.programEnrollment)
    .innerJoin(
      schema.program,
      and(
        eq(schema.program.projectId, schema.programEnrollment.projectId),
        eq(schema.program.id, schema.programEnrollment.programId),
      ),
    )
    .where(
      and(
        eq(schema.programEnrollment.projectId, projectId),
        eq(schema.programEnrollment.participantId, participantId),
        isNull(schema.programEnrollment.endsAt),
        at ? lte(schema.programEnrollment.startsAt, at) : undefined,
      ),
    );
}

/**
 * Enrolls a participant in `programId`. The caller holds the Program write
 * lock of the participant (rule R2), so its open enrollments cannot change
 * until the commit. A retry in the same Program returns the open enrollment.
 * An enrollment in a Program with referrers brings the participant's code;
 * the code outlives the enrollment, so a re-enrollment
 * reuses it.
 */
async function enrollLocked(
  tx: Transaction,
  projectId: string,
  participantId: string,
  programId: string,
) {
  const [program, open] = await Promise.all([
    findProgram(tx, projectId, programId),
    openEnrollments(tx, projectId, participantId),
  ]);
  if (!program) fail("not_found", "Program not found.");
  let enrollment = open.find(
    (row) => row.enrollment.programId === programId,
  )?.enrollment;
  if (!enrollment) {
    // A new enrollment needs a live Program. The share lock waits for
    // a lifecycle change of the Program, which takes it `FOR UPDATE`; a
    // retry of an open enrollment takes no lock.
    const [lifecycle] = await tx
      .select({
        status: schema.program.status,
        startDate: schema.program.startDate,
        endDate: schema.program.endDate,
      })
      .from(schema.program)
      .where(
        and(
          eq(schema.program.projectId, projectId),
          eq(schema.program.id, programId),
        ),
      )
      .for("share");
    // The clock after the lock (`serverNow`).
    const now = await serverNow(tx);
    if (!lifecycle || !programActiveAt(lifecycle, now))
      fail(
        "conflict",
        "The Program is not live, so it takes no new enrollments.",
      );
    [enrollment] = await tx
      .insert(schema.programEnrollment)
      .values({
        projectId,
        participantId,
        programId,
        startsAt: now,
      })
      .returning();
    if (!enrollment) throw new Error("Enrollment insert returned no row.");
  }
  if (hasReferrers(program.kind))
    await participantRefCode(tx, projectId, participantId, programId);
  return enrollmentResult(enrollment);
}

/**
 * Enrolls the participant, with its code, in each of the Programs in which it
 * was never enrolled, so an ended enrollment stays ended. It takes the
 * Program write lock of the participant and reads its enrollments after it,
 * so concurrent calls make one enrollment in each Program. Gives the ID of
 * the open enrollment of the participant in each of the Programs that has
 * one.
 */
export async function enrollWhereNeverEnrolled(
  tx: Transaction,
  projectId: string,
  participantId: string,
  programIds: string[],
) {
  const open = new Map<string, string>();
  if (programIds.length === 0) return open;
  await lockProgramParticipant(tx, projectId, participantId);
  const rows = await tx
    .select({
      id: schema.programEnrollment.id,
      programId: schema.programEnrollment.programId,
      endsAt: schema.programEnrollment.endsAt,
    })
    .from(schema.programEnrollment)
    .where(
      and(
        eq(schema.programEnrollment.projectId, projectId),
        eq(schema.programEnrollment.participantId, participantId),
        inArray(schema.programEnrollment.programId, programIds),
      ),
    );
  for (const row of rows)
    if (row.endsAt === null) open.set(row.programId, row.id);
  const enrolled = new Set(rows.map((row) => row.programId));
  for (const programId of programIds)
    if (!enrolled.has(programId))
      open.set(
        programId,
        (await enrollLocked(tx, projectId, participantId, programId))
          .enrollmentId,
      );
  return open;
}

/**
 * Enrolls the participant that the tenant names by `(kind, externalId)`, and
 * creates it when the Project does not have it. The /v1
 * enrollment and the enroll form of the Console Referrers list call it. Any
 * kind of participant can enroll.
 */
export function enrollParticipant(principal: Principal, input: unknown) {
  return operation(
    enrollParticipantSchema,
    principal,
    input,
    async (tx, body) => {
      const participant = await lockNamedParticipant(
        tx,
        principal,
        body.projectId,
        "enrollParticipant",
        body.participant,
      );
      return enrollLocked(tx, body.projectId, participant.id, body.programId);
    },
  );
}

/**
 * The Console `referrers.enrollById` operation: the participant by its RefRef
 * ID from the Console lists. It creates no participant.
 */
export function enrollParticipantById(principal: Principal, input: unknown) {
  return operation(enrollByIdSchema, principal, input, async (tx, body) => {
    await lockProgramParticipant(tx, body.projectId, body.participantId);
    return enrollLocked(tx, body.projectId, body.participantId, body.programId);
  });
}

export function endEnrollment(principal: Principal, input: unknown) {
  return operation(endEnrollmentSchema, principal, input, endEnrollmentIn);
}

/**
 * Ends an open enrollment in the transaction of its caller, after the
 * Program write lock of its participant; an ended one stays as it is.
 */
async function endEnrollmentIn(
  tx: Transaction,
  body: { projectId: string; enrollmentId: string },
) {
  const key = and(
    eq(schema.programEnrollment.projectId, body.projectId),
    eq(schema.programEnrollment.id, body.enrollmentId),
  );
  const [initial] = await tx.select().from(schema.programEnrollment).where(key);
  if (!initial) fail("not_found", "ProgramEnrollment not found.");
  await lockProgramParticipant(tx, body.projectId, initial.participantId);
  const [enrollment] = await tx
    .select()
    .from(schema.programEnrollment)
    .where(key);
  if (!enrollment) fail("not_found", "ProgramEnrollment not found.");
  if (enrollment.endsAt) return enrollmentResult(enrollment);
  // Retained touches and selected bindings must remain inside [startsAt,
  // endsAt).
  const [touch] = await tx
    .select({ occurredAt: schema.touch.occurredAt })
    .from(schema.touch)
    .where(
      and(
        eq(schema.touch.projectId, body.projectId),
        eq(schema.touch.enrollmentId, enrollment.id),
      ),
    )
    .orderBy(desc(schema.touch.occurredAt))
    .limit(1);
  const [binding] = await tx
    .select({ occurredAt: schema.referral.bindingOccurredAt })
    .from(schema.referral)
    .where(
      and(
        eq(schema.referral.projectId, body.projectId),
        eq(schema.referral.enrollmentId, enrollment.id),
      ),
    )
    .orderBy(desc(schema.referral.bindingOccurredAt))
    .limit(1);
  const lowerBound = Math.max(
    enrollment.startsAt.getTime(),
    touch?.occurredAt.getTime() ?? 0,
    binding?.occurredAt.getTime() ?? 0,
  );
  let endsAt = await serverNow(tx);
  if (endsAt.getTime() <= lowerBound) {
    await setTimeout(1);
    endsAt = await serverNow(tx);
  }
  if (endsAt.getTime() <= lowerBound)
    fail(
      "conflict",
      "Enrollment end must follow its start, touches, and recorded bindings.",
    );
  const [ended] = await tx
    .update(schema.programEnrollment)
    .set({
      endsAt,
      updatedAt: endsAt,
    })
    .where(
      and(
        eq(schema.programEnrollment.projectId, body.projectId),
        eq(schema.programEnrollment.id, enrollment.id),
      ),
    )
    .returning();
  if (!ended) throw new Error("Enrollment update returned no row.");
  return enrollmentResult(ended);
}

/**
 * The code of the participant in the Program, if it has one (one code per
 * participant and Program).
 */
export async function referralCodeOf(
  tx: Transaction,
  projectId: string,
  participantId: string,
  programId: string,
) {
  const [code] = await tx
    .select()
    .from(schema.referralCode)
    .where(
      and(
        eq(schema.referralCode.projectId, projectId),
        eq(schema.referralCode.participantId, participantId),
        eq(schema.referralCode.programId, programId),
      ),
    );
  return code;
}

/**
 * The code of the participant in the referral Program: the existing code, or
 * a new one. The caller holds the Program write lock of the participant. It
 * is the only path that issues a code, and the code outlives every
 * enrollment in its Program.
 */
export async function participantRefCode(
  tx: Transaction,
  projectId: string,
  participantId: string,
  programId: string,
  generate: () => string = newRefCode,
) {
  const program = await findProgram(tx, projectId, programId);
  if (!program) fail("not_found", "Program not found.");
  if (!hasReferrers(program.kind))
    fail("invalid", "A loyalty Program issues no codes.");
  let code = await referralCodeOf(tx, projectId, participantId, programId);
  // A code is unique across RefRef (`referral_code_code_unique`). A taken
  // code inserts nothing and the next attempt draws another; any other
  // conflict still fails, so the transaction stays usable.
  for (let attempt = 1; !code; attempt++) {
    if (attempt > refCodeAttempts)
      throw new Error(
        `No free referral code after ${refCodeAttempts} attempts.`,
      );
    [code] = await tx
      .insert(schema.referralCode)
      .values({
        projectId,
        participantId,
        programId,
        programKind: program.kind,
        code: generate(),
      })
      .onConflictDoNothing({ target: schema.referralCode.code })
      .returning();
  }
  return {
    refCodeId: code.id,
    participantId: code.participantId,
    programId: code.programId,
    code: code.code,
  };
}

/**
 * The /v1 code operation. It names the participant by `(kind, externalId)`
 * and creates it when the Project does not have it, and names the referral
 * Program of the code. The participant needs no open enrollment.
 */
export function createReferralCode(principal: Principal, input: unknown) {
  return operation(
    createReferralCodeSchema,
    principal,
    input,
    async (tx, body) => {
      const participant = await lockNamedParticipant(
        tx,
        principal,
        body.projectId,
        "createReferralCode",
        body.participant,
      );
      return participantRefCode(
        tx,
        body.projectId,
        participant.id,
        body.programId,
      );
    },
  );
}

/**
 * The Console `referrers.createRefCode` operation: the participant by its
 * RefRef ID.
 */
export function createReferralCodeForParticipant(
  principal: Principal,
  input: unknown,
) {
  return operation(
    createRefCodeByIdSchema,
    principal,
    input,
    async (tx, body) => {
      await lockProgramParticipant(tx, body.projectId, body.participantId);
      return participantRefCode(
        tx,
        body.projectId,
        body.participantId,
        body.programId,
      );
    },
  );
}

/**
 * A vanity slug for `code`, with an optional page where it lands, which must
 * be a page of the Project (`checkedDestination`). The caller holds the
 * Program write lock of the code owner. A slug of another code is a
 * conflict; a retry of the same slug returns the stored link.
 */
async function insertReferralLink(
  tx: Transaction,
  code: { projectId: string; id: string; programId: string },
  input: { slug: string; destinationUrl?: string | null },
) {
  const { projectId } = code;
  const destinationUrl =
    (await checkedDestination(
      tx,
      projectId,
      code.programId,
      input.destinationUrl,
    )) ?? null;
  await tx
    .insert(schema.referralLink)
    .values({ projectId, refCodeId: code.id, slug: input.slug, destinationUrl })
    .onConflictDoNothing({
      target: [schema.referralLink.projectId, schema.referralLink.slug],
    });
  const [link] = await tx
    .select()
    .from(schema.referralLink)
    .where(
      and(
        eq(schema.referralLink.projectId, projectId),
        eq(schema.referralLink.slug, input.slug),
      ),
    );
  if (!link || link.refCodeId !== code.id)
    fail("conflict", "Referral slug already points to another code.", [
      { path: "slug", message: "This slug is taken. Choose another one." },
    ]);
  return link;
}

/**
 * The /v1 link operation: a vanity link for the code of the participant that
 * the tenant names by `(kind, externalId)` in the Program. It resolves or
 * creates the participant as the other /v1 Program operations do, but it
 * issues no code: a participant without a code in the Program fails
 * `not_found`, and the transaction then writes nothing.
 */
export function createReferralLink(principal: Principal, input: unknown) {
  return operation(
    createReferralLinkSchema,
    principal,
    input,
    async (tx, body) => {
      const participant = await lockNamedParticipant(
        tx,
        principal,
        body.projectId,
        "createReferralLink",
        body.participant,
      );
      const code = await referralCodeOf(
        tx,
        body.projectId,
        participant.id,
        body.programId,
      );
      if (!code) fail("not_found", "Referral code not found.");
      const link = await insertReferralLink(tx, code, {
        slug: body.slug,
      });
      return { reflinkId: link.id, refCodeId: link.refCodeId, slug: link.slug };
    },
  );
}

/** The Console `referrers.createLink` operation: the code by its RefRef ID. */
export function createReferralLinkForCode(
  principal: Principal,
  input: unknown,
) {
  return operation(createLinkByIdSchema, principal, input, async (tx, body) => {
    const [code] = await tx
      .select()
      .from(schema.referralCode)
      .where(
        and(
          eq(schema.referralCode.projectId, body.projectId),
          eq(schema.referralCode.id, body.refCodeId),
        ),
      );
    if (!code) fail("not_found", "Referral code not found.");
    await lockProgramParticipant(tx, body.projectId, code.participantId);
    const link = await insertReferralLink(tx, code, {
      slug: body.slug,
      destinationUrl: body.destinationUrl,
    });
    return {
      reflinkId: link.id,
      refCodeId: link.refCodeId,
      slug: link.slug,
      destinationUrl: link.destinationUrl,
    };
  });
}

/** Publishes the next policy version under the Project lock. */
async function insertAttributionPolicy(
  tx: Transaction,
  author: schema.PrincipalRef,
  body: z.output<typeof publishAttributionPolicySchema>,
) {
  await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.id, body.projectId))
    .for("update");
  const publishedAt = await serverNow(tx);
  const effectiveAt = body.effectiveAt
    ? new Date(body.effectiveAt)
    : publishedAt;
  if (effectiveAt < publishedAt)
    fail("invalid", "Policy effectiveAt cannot precede its publication time.");
  const [latest] = await tx
    .select({ version: schema.attributionPolicyVersion.version })
    .from(schema.attributionPolicyVersion)
    .where(eq(schema.attributionPolicyVersion.projectId, body.projectId))
    .orderBy(desc(schema.attributionPolicyVersion.version))
    .limit(1);
  const [created] = await tx
    .insert(schema.attributionPolicyVersion)
    .values({
      projectId: body.projectId,
      version: (latest?.version ?? 0) + 1,
      publishedAt,
      effectiveAt,
      windowDays: body.windowDays,
      refereeMustBeNew: body.refereeMustBeNew,
      selectionMode: "last_touch",
      preservationMode: "preserve_recorded_lead",
      author,
      changeNote: body.changeNote,
    })
    .returning();
  if (!created) throw new Error("Policy insert returned no row.");
  return {
    policyVersionId: created.id,
    version: created.version,
    publishedAt: created.publishedAt.toISOString(),
    effectiveAt: created.effectiveAt.toISOString(),
    windowDays: created.windowDays,
    refereeMustBeNew: created.refereeMustBeNew,
    selectionMode: created.selectionMode,
    preservationMode: created.preservationMode,
  };
}

export function publishAttributionPolicy(principal: Principal, input: unknown) {
  return operation(
    publishAttributionPolicySchema,
    principal,
    input,
    (tx, body) => insertAttributionPolicy(tx, principalRef(principal), body),
  );
}

/** Server-chosen values of one Project of a pair. */
type EnvironmentSetup = {
  projectId?: string;
  slug: string;
  clientSecret: string;
};

/**
 * Server-chosen setup values. createProject generates them; the configuration
 * seed (seed.ts) fixes them. No Console or API input supplies them.
 */
type ProjectSetup = {
  refereeMustBeNew?: boolean;
  workspaceId: string;
  author: schema.PrincipalRef;
  live: EnvironmentSetup;
  sandbox: EnvironmentSetup;
};

/** One Project of a pair, its client secret, and version 1 of its policy. */
async function insertEnvironmentProject(
  tx: Transaction,
  body: ProjectFields,
  { workspaceId, author, refereeMustBeNew }: ProjectSetup,
  values: EnvironmentSetup,
  environment:
    { environment: "live" } | { environment: "sandbox"; liveProjectId: string },
) {
  const [project] = await tx
    .insert(schema.project)
    .values({
      ...body,
      ...environment,
      id: values.projectId,
      workspaceId,
      slug: values.slug,
    })
    .returning();
  if (!project) throw new Error("Project insert returned no row.");
  const [secret] = await tx
    .insert(schema.projectSecrets)
    .values({
      projectId: project.id,
      clientId: randomBytes(12).toString("hex"),
      clientSecret: values.clientSecret,
    })
    .returning();
  if (!secret) throw new Error("Project secret insert returned no row.");
  await insertAttributionPolicy(
    tx,
    author,
    parse(publishAttributionPolicySchema, {
      projectId: project.id,
      changeNote: "Initial 90-day last eligible touch policy",
      refereeMustBeNew,
    }),
  );
  return {
    ...project,
    clientId: secret.clientId,
    clientSecret: secret.clientSecret,
  };
}

/**
 * The one Project setup path. A Live Project and its Sandbox Project,
 * each with its own slug, client secret, and version 1 of
 * its attribution policy, commit together in `tx`.
 */
export async function insertProject(
  tx: Transaction,
  body: ProjectFields,
  setup: ProjectSetup,
) {
  const live = await insertEnvironmentProject(tx, body, setup, setup.live, {
    environment: "live",
  });
  const sandbox = await insertEnvironmentProject(
    tx,
    body,
    setup,
    setup.sandbox,
    { environment: "sandbox", liveProjectId: live.id },
  );
  return { ...live, sandbox };
}

/** A new Project client secret: 32 random bytes in hex. */
const newClientSecret = () => randomBytes(32).toString("hex");

/** A generated slug and client secret for one Project of a pair. */
const generatedSetup = (): EnvironmentSetup => ({
  slug: projectSlug(),
  clientSecret: newClientSecret(),
});

/** A Project pair with generated setup values in the principal's Workspace. */
const insertGeneratedProject = async (
  tx: Transaction,
  principal: Principal,
  body: ProjectFields,
) => {
  const [first] = await tx
    .select({ id: schema.project.id })
    .from(schema.project)
    .where(eq(schema.project.workspaceId, principal.workspaceId))
    .limit(1);
  if (!first) await nameWorkspaceAfterFirstProject(tx, principal, body.name);
  return insertProject(tx, body, {
    workspaceId: principal.workspaceId,
    author: principalRef(principal),
    live: generatedSetup(),
    sandbox: generatedSetup(),
  });
};

/**
 * Names the Workspace after its first Project, "<Project>'s Workspace", while
 * it still has the name that sign-up gave it ("<user>'s Workspace"). A
 * Workspace that a member renamed keeps its name.
 */
async function nameWorkspaceAfterFirstProject(
  tx: Transaction,
  principal: Principal,
  projectName: string,
) {
  if (principal.kind !== "user" || !principal.id) return;
  const [row] = await tx
    .select({
      workspaceName: schema.workspace.name,
      userName: schema.user.name,
      email: schema.user.email,
    })
    .from(schema.workspace)
    .innerJoin(schema.user, eq(schema.user.id, principal.id))
    .where(eq(schema.workspace.id, principal.workspaceId));
  if (
    !row ||
    row.workspaceName !==
      defaultWorkspaceName({ name: row.userName, email: row.email })
  )
    return;
  await tx
    .update(schema.workspace)
    .set({ name: `${projectName}'s Workspace`, updatedAt: new Date() })
    .where(eq(schema.workspace.id, principal.workspaceId));
}

/**
 * `projectSecrets.rotate`: replaces the Project's client secret with a new
 * one. The cut-over is immediate: the old secret no longer verifies a Widget
 * token or a handoff once the transaction commits. The client ID stays.
 */
export function rotateProjectSecret(principal: Principal, input: unknown) {
  return operation(
    z.strictObject({ projectId: id }),
    principal,
    input,
    async (tx, body) => {
      // One value for every row of the Project, so no old secret remains.
      const [secret] = await tx
        .update(schema.projectSecrets)
        .set({ clientSecret: newClientSecret(), updatedAt: new Date() })
        .where(eq(schema.projectSecrets.projectId, body.projectId))
        .returning({
          clientId: schema.projectSecrets.clientId,
          clientSecret: schema.projectSecrets.clientSecret,
        });
      if (!secret) fail("not_found", "No secrets found for this project");
      return secret;
    },
  );
}

/**
 * Creates a Project pair in the principal's Workspace through insertProject.
 * The first Project of a Workspace that still has its sign-up name renames
 * it after the Project.
 */
export function createProject(principal: Principal, input: unknown) {
  return workspaceOperation(projectSchema, principal, input, (tx, body) =>
    insertGeneratedProject(tx, principal, body),
  );
}
