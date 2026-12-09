import { z } from "zod";
import { participantKindSchema } from "../../v1/participants";
import {
  byId,
  type ConsoleContract,
  consoleDateSchema as date,
  nullableText,
  page,
  projectRecord,
  text,
} from "./common";
import { event } from "./events";
import { referral } from "./referrals";

/**
 * A participant: an external party of the Project, an individual or a group.
 */
export const participant = z.object({
  ...projectRecord,
  kind: participantKindSchema,
  externalId: text,
  name: nullableText,
  email: nullableText,
});
const enrollment = z.object({
  ...projectRecord,
  participantId: text,
  programId: text,
  startsAt: date,
  endsAt: date.nullable(),
});
export const referralCode = z.object({
  ...projectRecord,
  code: text,
  participantId: text,
  programId: text,
});
export const referralLink = z.object({
  ...projectRecord,
  slug: text,
  refCodeId: text,
});

export const participantContracts = {
  // A page of the participants, of all kinds or of one kind.
  "participants.getAll": {
    request: z.strictObject({
      ...page.shape,
      kind: participantKindSchema.optional(),
    }),
    response: z.array(
      participant.extend({
        // It has an enrollment, open or ended.
        isReferrer: z.boolean(),
        // A referral names it as the referee.
        isReferee: z.boolean(),
      }),
    ),
  },
  "participants.getById": {
    request: byId,
    response: z.object({
      participant,
      enrollments: z.array(enrollment),
      // One code per referral Program.
      refCodes: z.array(referralCode),
      links: z.array(referralLink),
      // The referral that names it as the referee.
      referredBy: referral.nullable(),
      // The 100 newest referrals that name it as the referrer.
      referrals: z.array(referral),
      // The 100 newest Events whose participant it is.
      events: z.array(event),
    }),
  },
} satisfies Record<string, ConsoleContract>;
