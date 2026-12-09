import { z } from "zod";
import { type ConsoleContract, text } from "./common";
import { participant } from "./participants";

export const searchContracts = {
  // Participant and Program matches. The webapp owns its catalog of settings pages.
  "search.global": {
    request: z.strictObject({ query: z.string().max(100) }),
    response: z.object({
      participants: z.array(
        participant.pick({
          id: true,
          kind: true,
          externalId: true,
          name: true,
          email: true,
        }),
      ),
      programs: z.array(z.object({ id: text, name: text })),
    }),
  },
} satisfies Record<string, ConsoleContract>;
