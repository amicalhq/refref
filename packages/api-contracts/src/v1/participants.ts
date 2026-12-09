import { participantKinds, referralIdentifierSchema } from "@refref/types";
import { z } from "zod";

export const participantKindSchema = z.enum(participantKinds);

/** A tenant's external ID. */
const externalIdSchema = referralIdentifierSchema;

/**
 * A participant as the tenant names it. `(kind, externalId)`
 * is one participant of a Project: `(individual, "42")` and `(group, "42")`
 * are two participants. A trusted call that names an unknown participant
 * creates it; evidence completion and paid history only resolve it. RefRef
 * never matches or merges participants.
 */
export const participantRefSchema = z.strictObject({
  kind: participantKindSchema,
  externalId: externalIdSchema,
});

/** The individual who acted for the participant of a fact. */
export const actorRefSchema = z.strictObject({
  kind: z.literal("individual"),
  externalId: externalIdSchema,
});

export type ParticipantRef = z.infer<typeof participantRefSchema>;

/**
 * The contact email of a participant (`participant.email`), which
 * `PUT /v1/participants` and the `email` claim of the Widget JWT write.
 */
export const participantEmailSchema = z.email().max(320);

/**
 * `PUT /v1/participants`: the participant that the tenant names, with the
 * fields to write. The call resolves the participant or creates it. A field
 * that the body leaves out stays as it is; `null` clears `name` or `email`.
 */
export const upsertParticipantSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  participant: participantRefSchema,
  name: z.string().trim().min(1).max(200).nullable().optional(),
  email: participantEmailSchema.nullable().optional(),
});

/**
 * `POST /v1/participants/rekey`: renames the participant that
 * the tenant names to `newExternalId`. The kind stays. The old ID is retired:
 * it keeps naming the same participant and never names another one.
 */
export const rekeyParticipantSchema = z.strictObject({
  projectId: referralIdentifierSchema,
  participant: participantRefSchema,
  newExternalId: externalIdSchema,
});

/** A participant as `PUT /v1/participants` and the rekey answer it. */
export const participantSchema = z.object({
  participantId: z.string(),
  kind: participantKindSchema,
  externalId: z.string(),
  name: z.string().nullable(),
  email: z.string().nullable(),
});
