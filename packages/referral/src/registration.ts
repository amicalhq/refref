import { schema } from "@refref/coredb";
import { upsertParticipantSchema } from "@refref/api-contracts/v1";
import { eq, sql } from "drizzle-orm";
import { ensureParticipants, lockParty } from "./participants.js";
import { operation, type Principal } from "./service.js";

/**
 * `PUT /v1/participants`: resolves the participant that the tenant names by
 * `(kind, externalId)`, also by an ID that a rekey retired, and answers with
 * its current external ID; or creates it with the provenance
 * `upsertParticipant`, and writes the `name` and `email` that the body gives.
 * `null` clears a name or an email. The party lock serializes the write with
 * the facts of the participant.
 */
export function upsertParticipant(principal: Principal, input: unknown) {
  return operation(
    upsertParticipantSchema,
    principal,
    input,
    async (tx, body) => {
      const [named] = await ensureParticipants(
        tx,
        principal,
        body.projectId,
        "upsertParticipant",
        [body.participant],
      );
      const party = await lockParty(
        tx,
        body.projectId,
        named.id,
        "no key update",
      );
      const changes = {
        ...(body.name !== undefined &&
          body.name !== party.name && { name: body.name }),
        ...(body.email !== undefined &&
          body.email !== party.email && { email: body.email }),
      };
      let row = party;
      if (Object.keys(changes).length > 0) {
        const [updated] = await tx
          .update(schema.participant)
          .set({ ...changes, updatedAt: sql`now()` })
          .where(eq(schema.participant.id, party.id))
          .returning();
        if (!updated) throw new Error("Participant update returned no row.");
        row = updated;
      }
      // A retired ID names the participant; the answer gives its current ID.
      return {
        participantId: row.id,
        kind: row.kind,
        externalId: row.externalId,
        name: row.name,
        email: row.email,
      };
    },
  );
}
