import { schema } from "@refref/coredb";
import {
  paidHistoryEvidenceIntakeSchema,
  type PaidHistoryEvidenceIntake,
} from "@refref/api-contracts/v1";
import { and, eq } from "drizzle-orm";
import { lockPartyByRef } from "./participants.js";
import { serverNow } from "./programs.js";
import { wakeParticipant } from "./queue.js";
import {
  apiSource,
  fail,
  fingerprint,
  operation,
  sameFacts,
  principalRef,
  type Principal,
  type SourceNamespace,
  type Transaction,
} from "./service.js";

export const submitPaidHistory = (principal: Principal, input: unknown) =>
  operation(
    paidHistoryEvidenceIntakeSchema,
    principal,
    input,
    async (tx, body) =>
      acceptPaidHistory(
        tx,
        principal,
        body,
        await apiSource(tx, body.projectId),
      ),
  );

/**
 * The transaction body of paid-history intake. The proof comes from `source`
 * and covers the purchases of that source.
 */
async function acceptPaidHistory(
  tx: Transaction,
  principal: Principal,
  body: PaidHistoryEvidenceIntake,
  source: SourceNamespace,
) {
  // A proof covers the purchases of a known participant, so it only resolves
  // it.
  const party = await lockPartyByRef(tx, body.projectId, body.participant);
  // A proof belongs to the participant and serves every purchase rule.
  if (new Date(body.coverage.through).getTime() > Date.now())
    fail("invalid", "History coverage cannot attest to future purchases.");
  if (body.supersedesEvidenceId) {
    const [previous] = await tx
      .select()
      .from(schema.paidHistoryEvidence)
      .where(
        and(
          eq(schema.paidHistoryEvidence.projectId, body.projectId),
          eq(schema.paidHistoryEvidence.id, body.supersedesEvidenceId),
          eq(schema.paidHistoryEvidence.participantId, party.id),
        ),
      );
    if (!previous)
      fail("not_found", "Superseded evidence not found for this participant.");
  }
  // The source snapshot is audit data: a retry keeps the first value.
  const { sourceSnapshot, ...identity } = body;
  const normalized = {
    ...identity,
    coverage: {
      ...body.coverage,
      from: new Date(body.coverage.from).toISOString(),
      through: new Date(body.coverage.through).toISOString(),
      purchaseKeys: [...body.coverage.purchaseKeys].sort((a, b) => {
        const left = JSON.stringify([a.resourceType, a.externalResourceId]);
        const right = JSON.stringify([b.resourceType, b.externalResourceId]);
        return left < right ? -1 : left > right ? 1 : 0;
      }),
    },
  };
  const factsHash = fingerprint(normalized);
  const [existing] = await tx
    .select()
    .from(schema.paidHistoryEvidence)
    .where(
      and(
        eq(schema.paidHistoryEvidence.projectId, body.projectId),
        eq(schema.paidHistoryEvidence.sourceNamespaceId, source.id),
        eq(schema.paidHistoryEvidence.sourceEvidenceId, body.sourceEvidenceId),
      ),
    );
  if (existing) {
    sameFacts(existing.factsHash, factsHash);
    return { evidenceId: existing.id };
  }
  const [evidence] = await tx
    .insert(schema.paidHistoryEvidence)
    .values({
      projectId: body.projectId,
      participantId: party.id,
      sourceNamespaceId: source.id,
      sourceEvidenceId: body.sourceEvidenceId,
      coveredFrom: new Date(normalized.coverage.from),
      coveredThrough: new Date(normalized.coverage.through),
      purchaseKeys: normalized.coverage.purchaseKeys,
      complete: body.coverage.complete,
      sourceSnapshot: {
        supplied: sourceSnapshot,
        authenticatedSubject: principalRef(principal),
        workspaceId: principal.workspaceId,
      },
      supersedesEvidenceId: body.supersedesEvidenceId,
      factsHash,
    })
    .returning();
  if (!evidence) throw new Error("History evidence insert returned no row");
  await tx.insert(schema.paidHistoryNamespace).values({
    projectId: body.projectId,
    evidenceId: evidence.id,
    sourceNamespaceId: source.id,
  });
  // Durable pending Events are discoverable even if the request process exits.
  await wakeParticipant(tx, body.projectId, party.id, await serverNow(tx));
  return { evidenceId: evidence.id };
}
