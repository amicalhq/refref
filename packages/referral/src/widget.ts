import { schema } from "@refref/coredb";
import { referralIdentifierSchema } from "@refref/types";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  participantEmailSchema,
  participantRefSchema,
} from "@refref/api-contracts/v1";
import {
  ensureParticipants,
  lockProgramParticipant,
  participantByRef,
  updateParticipantProfile,
} from "./participants.js";
import {
  enrollWhereNeverEnrolled,
  programActiveAt,
  programLandingPage,
  referralCodeOf,
  serverNow,
} from "./programs.js";
import { programTerms } from "./offers.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";
import { projectBrandColumns } from "./project-brand.js";
import { latestRewardAt } from "./widget-activity.js";

/**
 * What the Widget JWT names: the Program with its Project, the participant,
 * and the optional contact email.
 */
const widgetInitSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  programId: referralIdentifierSchema,
  participant: participantRefSchema,
  email: participantEmailSchema.optional(),
});

/** The brand of a Project, as the Widget shows it. */
async function projectBrand(tx: Transaction, projectId: string) {
  const [row] = await tx
    .select({ name: schema.project.name, ...projectBrandColumns })
    .from(schema.project)
    .where(eq(schema.project.id, projectId));
  if (!row) fail("not_found", "Project not found.");
  return row;
}

type Program = typeof schema.program.$inferSelect;

/**
 * The "Powered by RefRef" badge of a Program: it shows unless the Program
 * turned it off. Widget init and capture use it.
 */
export const showsBranding = (showBadge: boolean | null | undefined) =>
  showBadge !== false;

/**
 * What the Widget shows of a Program in every state: its Widget settings,
 * the Project's brand, and the badge.
 */
async function widgetPresentation(tx: Transaction, program: Program) {
  return {
    widgetConfig: program.config?.widgetConfig,
    brand: await projectBrand(tx, program.projectId),
    showBranding: showsBranding(program.config?.widgetConfig.showBadge),
  };
}

/** The enrollments, open and ended, of the participant in the Program. */
const enrollmentsIn = (
  tx: Transaction,
  program: Program,
  participantId: string,
) =>
  tx
    .select({
      id: schema.programEnrollment.id,
      startsAt: schema.programEnrollment.startsAt,
      endsAt: schema.programEnrollment.endsAt,
    })
    .from(schema.programEnrollment)
    .where(
      and(
        eq(schema.programEnrollment.projectId, program.projectId),
        eq(schema.programEnrollment.participantId, participantId),
        eq(schema.programEnrollment.programId, program.id),
      ),
    );

/**
 * Widget init. The Widget JWT names the Program and the participant by
 * `(kind, externalId)`. The Widget shows only a referral Program: a loyalty
 * Program has no referrer, so init refuses it. Init
 * resolves the participant, or creates it with the provenance
 * `initializeWidget` on a miss, before it takes any lock. The optional
 * `email` claim of the token sets the contact email of the participant;
 * without it, the stored email stays. In an active Program,
 * a participant that was never enrolled there is enrolled, with its code
 * (`enrollWhereNeverEnrolled`). An enrolled participant gets its code in the
 * Program, the offer of the Program (its referrer and
 * referee terms in force), and the time of its newest Reward. A participant
 * without an open enrollment in the active Program gets the history of the
 * Program when it was enrolled there, so the Widget can show its Rewards.
 * Init records no fact. The API route builds the principal `system:widget`
 * in the Workspace of the Project, and builds the link URLs and the Widget
 * configuration from the result.
 */
export function initializeWidget(principal: Principal, input: unknown) {
  return operation(widgetInitSchema, principal, input, async (tx, body) => {
    const [program] = await tx
      .select()
      .from(schema.program)
      .where(
        and(
          eq(schema.program.projectId, body.projectId),
          eq(schema.program.id, body.programId),
        ),
      );
    if (!program) fail("not_found", "Program not found.");
    if (program.kind !== "referral")
      fail("invalid", "The Widget shows only a referral Program.");
    const participant =
      (await participantByRef(tx, body.projectId, body.participant)) ??
      (
        await ensureParticipants(
          tx,
          principal,
          body.projectId,
          "initializeWidget",
          [body.participant],
        )
      )[0];
    const participantId = participant.id;
    if (body.email !== undefined && body.email !== participant.email) {
      await lockProgramParticipant(tx, body.projectId, participantId);
      await updateParticipantProfile(tx, body.projectId, participantId, {
        email: body.email,
      });
    }
    const [now, enrollments] = await Promise.all([
      serverNow(tx),
      enrollmentsIn(tx, program, participantId),
    ]);
    // An ended enrollment stays ended: init enrolls only a participant that
    // was never enrolled in the Program.
    const enrollmentId = !programActiveAt(program, now)
      ? undefined
      : enrollments.length === 0
        ? (
            await enrollWhereNeverEnrolled(tx, body.projectId, participantId, [
              program.id,
            ])
          ).get(program.id)
        : enrollments.find((row) => row.endsAt === null && row.startsAt <= now)
            ?.id;
    if (!enrollmentId)
      return {
        status: "not_enrolled" as const,
        participantId,
        history:
          enrollments.length > 0
            ? {
                programId: program.id,
                ...(await widgetPresentation(tx, program)),
                latestRewardAt: await latestRewardAt(
                  tx,
                  body.projectId,
                  program.id,
                  participantId,
                ),
              }
            : null,
      };
    // The code of the Program survives a re-enrollment.
    const code = await referralCodeOf(
      tx,
      body.projectId,
      participantId,
      program.id,
    );
    // Without a landing page, the Widget shares the code, not a link.
    const sharesLink = programLandingPage(program) !== undefined;
    const [referrer, referee] = await Promise.all([
      programTerms(tx, [program], now, "referrer"),
      programTerms(tx, [program], now, "referee"),
    ]);
    return {
      status: "enrolled" as const,
      participantId,
      enrollmentId,
      programId: program.id,
      refCode: code ? { id: code.id, code: code.code } : null,
      sharesLink,
      ...(await widgetPresentation(tx, program)),
      offer: {
        referrer: referrer.get(program.id) ?? [],
        referee: referee.get(program.id) ?? [],
      },
      latestRewardAt: await latestRewardAt(
        tx,
        body.projectId,
        program.id,
        participantId,
      ),
    };
  });
}
