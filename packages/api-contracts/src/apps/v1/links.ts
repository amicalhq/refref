import { referralLinkSlugSchema } from "@refref/types";
import { z } from "zod";
import {
  type ConsoleContract,
  consoleDateSchema,
  count,
  id,
  linkDestinationInput,
  nullableText,
  page,
  text,
} from "./common";

/**
 * A vanity link of the Project on the Links page: its code, the code
 * owner, its Program, and its clicks (the click touches through the link).
 */
const linkRow = z.object({
  id: text,
  createdAt: consoleDateSchema,
  slug: text,
  destinationUrl: nullableText,
  refCodeId: text,
  refCode: text,
  programId: text,
  programName: text,
  participantId: text,
  participantName: nullableText,
  participantExternalId: text,
  clicks: count,
});

/** The Links page of the Console: all vanity links of the Project. */
export const linkContracts = {
  // A page of the links, newest first.
  "links.getAll": { request: page, response: z.array(linkRow) },
  // A new slug, a new destination, or both. A link keeps its code.
  "links.update": {
    request: z.strictObject({
      linkId: id,
      slug: referralLinkSlugSchema.optional(),
      destinationUrl: linkDestinationInput.optional(),
    }),
    response: linkRow,
  },
} satisfies Record<string, ConsoleContract>;
