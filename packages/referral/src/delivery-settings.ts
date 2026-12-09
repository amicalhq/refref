import { schema } from "@refref/coredb";
import {
  consoleContracts,
  updateDeliverySettingsSchema,
} from "@refref/api-contracts/apps/v1";
import {
  fulfillmentMethodsByKind,
  referralIdentifierSchema,
} from "@refref/types";
import { and, eq, sql } from "drizzle-orm";
import { deliveryMethodFor } from "./fulfillment.js";
import { refuseEndedProgram } from "./program-lifecycle.js";
import { findProgram } from "./programs.js";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";

type Settings = typeof schema.programDeliverySettings.$inferSelect;

/** The Program of the Project, or `not_found`. A `write` refuses an ended Program. */
async function programScope(
  tx: Transaction,
  projectId: string,
  programId: string,
  write = false,
) {
  const program = await findProgram(tx, projectId, programId);
  if (!program) fail("not_found", "Program not found.");
  if (write) refuseEndedProgram(program);
}

/**
 * The delivery settings of a Program: the method of each benefit kind (the
 * kind's default without a settings row), and the methods that each kind can
 * choose.
 */
function answer(programId: string, row: Settings | undefined) {
  return {
    programId,
    cashMethod: deliveryMethodFor("cash", row),
    creditMethod: deliveryMethodFor("credit", row),
    discountMethod: deliveryMethodFor("discount", row),
    customMethod: deliveryMethodFor("custom", row),
    options: {
      cash: [...fulfillmentMethodsByKind.cash],
      credit: [...fulfillmentMethodsByKind.credit],
      discount: [...fulfillmentMethodsByKind.discount],
      custom: [...fulfillmentMethodsByKind.custom],
    },
    updatedAt: row?.updatedAt ?? null,
  };
}

async function storedSettings(
  tx: Transaction,
  projectId: string,
  programId: string,
) {
  const [row] = await tx
    .select()
    .from(schema.programDeliverySettings)
    .where(
      and(
        eq(schema.programDeliverySettings.projectId, projectId),
        eq(schema.programDeliverySettings.programId, programId),
      ),
    );
  return row;
}

const getSchema = consoleContracts["deliverySettings.get"].request.safeExtend({
  projectId: referralIdentifierSchema,
});

/** `deliverySettings.get`. */
export function getDeliverySettings(principal: Principal, input: unknown) {
  return operation(getSchema, principal, input, async (tx, body) => {
    await programScope(tx, body.projectId, body.programId);
    return answer(
      body.programId,
      await storedSettings(tx, body.projectId, body.programId),
    );
  });
}

/**
 * `deliverySettings.update`: sets the method of the kinds that it names. The
 * change applies to the Rewards earned after it; a Reward keeps the method
 * that its fulfillment record got at earning.
 */
export function updateDeliverySettings(principal: Principal, input: unknown) {
  return operation(
    updateDeliverySettingsSchema,
    principal,
    input,
    async (tx, body) => {
      await programScope(tx, body.projectId, body.programId, true);
      const changes = {
        ...(body.cashMethod && { cashMethod: body.cashMethod }),
        ...(body.creditMethod && { creditMethod: body.creditMethod }),
        ...(body.discountMethod && { discountMethod: body.discountMethod }),
        ...(body.customMethod && { customMethod: body.customMethod }),
      };
      if (Object.keys(changes).length === 0)
        return answer(
          body.programId,
          await storedSettings(tx, body.projectId, body.programId),
        );
      const [row] = await tx
        .insert(schema.programDeliverySettings)
        .values({
          projectId: body.projectId,
          programId: body.programId,
          ...changes,
        })
        .onConflictDoUpdate({
          target: [
            schema.programDeliverySettings.projectId,
            schema.programDeliverySettings.programId,
          ],
          set: { ...changes, updatedAt: sql`now()` },
        })
        .returning();
      return answer(body.programId, row);
    },
  );
}
