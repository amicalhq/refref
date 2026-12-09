import { schema } from "@refref/coredb";
import { and, eq } from "drizzle-orm";
import { fail, sameFacts, type Transaction } from "./service.js";

/** A fact of `participantId`, the participant of the fact. */
type FactTarget = { projectId: string; participantId: string } & (
  | { eventId: string; subscriptionFactId?: never }
  | { subscriptionFactId: string; eventId?: never }
);

export async function recordReceipt(
  tx: Transaction,
  target: FactTarget,
  sourceNamespaceId: string,
  sourceDeliveryId: string | undefined,
  payloadHash: string,
) {
  if (!sourceDeliveryId) return;
  await tx
    .insert(schema.intakeReceipt)
    .values({ ...target, sourceNamespaceId, sourceDeliveryId, payloadHash })
    .onConflictDoNothing({
      target: [
        schema.intakeReceipt.projectId,
        schema.intakeReceipt.sourceNamespaceId,
        schema.intakeReceipt.sourceDeliveryId,
      ],
    });
  const [receipt] = await tx
    .select()
    .from(schema.intakeReceipt)
    .where(
      and(
        eq(schema.intakeReceipt.projectId, target.projectId),
        eq(schema.intakeReceipt.sourceNamespaceId, sourceNamespaceId),
        eq(schema.intakeReceipt.sourceDeliveryId, sourceDeliveryId),
      ),
    );
  if (
    !receipt ||
    receipt.eventId !== (target.eventId ?? null) ||
    receipt.subscriptionFactId !== (target.subscriptionFactId ?? null)
  )
    fail("conflict", "Delivery key already identifies another fact.");
  sameFacts(receipt.payloadHash, payloadHash);
}
