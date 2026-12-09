import {
  referralIdentifierSchema,
  referralLinkSlugSchema,
} from "@refref/types";
import { z } from "zod";
import { participantRefSchema } from "./participants";

const id = referralIdentifierSchema;

/**
 * The Program operations of a participant. Each names the participant by the
 * tenant's `(kind, externalId)` and resolves it or creates it. An enrollment is
 * named by its ID.
 */
export const enrollParticipantSchema = z.strictObject({
  projectId: id,
  participant: participantRefSchema,
  programId: id,
});
export const endEnrollmentSchema = z.strictObject({
  projectId: id,
  enrollmentId: id,
});
/**
 * A participant owns at most one code in each referral Program, and the code
 * outlives each enrollment.
 */
export const createReferralCodeSchema = z.strictObject({
  projectId: id,
  participant: participantRefSchema,
  programId: id,
});
/** A vanity link for the code of the participant in the Program. */
export const createReferralLinkSchema = z.strictObject({
  projectId: id,
  participant: participantRefSchema,
  programId: id,
  slug: referralLinkSlugSchema,
});
