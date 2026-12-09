import { referralInstantSchema, referralLinkSlugSchema } from "@refref/types";
import { z } from "zod";
import { enrollParticipantSchema } from "../../v1/enrollments";
import {
  type ConsoleContract,
  id,
  linkDestinationInput,
  nullableText,
  page,
  text,
} from "./common";
import { participant } from "./participants";

/** The enrollment result of `referrers.enroll` and `referrers.endEnrollment`. */
const enrollmentResult = z.object({
  enrollmentId: text,
  participantId: text,
  programId: text,
  startsAt: referralInstantSchema,
  endsAt: referralInstantSchema.nullable(),
});

/**
 * The Referrers page: the participants that can refer, and their Program
 * actions. `participants.getById` gives the detail of a participant.
 */
export const referrerContracts = {
  // A page of the participants that have an enrollment, open or ended.
  "referrers.getAll": { request: page, response: z.array(participant) },
  // The enroll form of the Referrers list names the participant by the
  // tenant's (kind, externalId), and resolves it or creates it.
  "referrers.enroll": {
    request: enrollParticipantSchema.omit({ projectId: true }),
    response: enrollmentResult,
  },
  // The Program actions of one participant name it by the RefRef ID from the
  // Console lists, as the code and link actions do.
  "referrers.enrollById": {
    request: z.strictObject({ participantId: id, programId: id }),
    response: enrollmentResult,
  },
  "referrers.endEnrollment": {
    request: z.strictObject({ enrollmentId: id }),
    response: enrollmentResult,
  },
  "referrers.createRefCode": {
    request: z.strictObject({ participantId: id, programId: id }),
    response: z.object({
      refCodeId: text,
      participantId: text,
      programId: text,
      code: text,
    }),
  },
  "referrers.createLink": {
    request: z.strictObject({
      refCodeId: id,
      slug: referralLinkSlugSchema,
      destinationUrl: linkDestinationInput.optional(),
    }),
    response: z.object({
      reflinkId: text,
      refCodeId: text,
      slug: text,
      destinationUrl: nullableText,
    }),
  },
} satisfies Record<string, ConsoleContract>;
