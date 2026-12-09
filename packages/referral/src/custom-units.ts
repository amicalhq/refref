import { schema } from "@refref/coredb";
import {
  createCustomUnitSchema,
  customUnitKeySchema,
  listCustomUnitsSchema,
  updateCustomUnitSchema,
  type CustomUnit,
} from "@refref/api-contracts/v1";
import { and, asc, countDistinct, eq, sql } from "drizzle-orm";
import { z } from "zod";
import {
  fail,
  operation,
  type Principal,
  type Transaction,
} from "./service.js";

type Row = typeof schema.customUnit.$inferSelect;

/** A unit in the `/v1` form. */
const publicUnit = (row: Row): CustomUnit => ({
  id: row.id,
  key: row.key,
  name: row.name,
  namePlural: row.namePlural,
  archived: row.archivedAt !== null,
  createdAt: row.createdAt.toISOString(),
  updatedAt: row.updatedAt.toISOString(),
});

/** The units of a Project, oldest first, with how many rules and Programs use each. */
async function unitsWithUsage(
  tx: Transaction,
  projectId: string,
  key?: string,
) {
  const unit = schema.customUnit;
  const terms = schema.rewardTermsVersion;
  return tx
    .select({
      unit,
      ruleCount: countDistinct(terms.ruleId),
      programCount: countDistinct(terms.programId),
    })
    .from(unit)
    .leftJoin(
      terms,
      and(eq(terms.projectId, unit.projectId), eq(terms.customUnitId, unit.id)),
    )
    .where(
      and(eq(unit.projectId, projectId), key ? eq(unit.key, key) : undefined),
    )
    .groupBy(unit.id)
    .orderBy(asc(unit.createdAt), asc(unit.id));
}

const consoleUnit = (
  row: Awaited<ReturnType<typeof unitsWithUsage>>[number],
) => ({
  ...row.unit,
  ruleCount: row.ruleCount,
  programCount: row.programCount,
});

async function insertUnit(
  tx: Transaction,
  body: z.output<typeof createCustomUnitSchema>,
) {
  const [existing] = await tx
    .select({ id: schema.customUnit.id })
    .from(schema.customUnit)
    .where(
      and(
        eq(schema.customUnit.projectId, body.projectId),
        eq(schema.customUnit.key, body.key),
      ),
    );
  if (existing)
    fail("conflict", `The Project already has a custom unit "${body.key}".`);
  const [created] = await tx
    .insert(schema.customUnit)
    .values({
      projectId: body.projectId,
      key: body.key,
      name: body.name,
      namePlural: body.namePlural ?? body.name,
    })
    .returning();
  if (!created) throw new Error("Custom unit insert returned no row.");
  return created;
}

/**
 * Renames or archives a unit. A new name shows everywhere at
 * once; the key stays, so the product's mapping stays valid.
 */
async function changeUnit(
  tx: Transaction,
  body: z.output<typeof updateCustomUnitSchema>,
) {
  const [updated] = await tx
    .update(schema.customUnit)
    .set({
      ...(body.name !== undefined && { name: body.name }),
      ...(body.namePlural !== undefined && { namePlural: body.namePlural }),
      ...(body.archived !== undefined && {
        archivedAt: body.archived ? sql`now()` : null,
      }),
      updatedAt: sql`now()`,
    })
    .where(
      and(
        eq(schema.customUnit.projectId, body.projectId),
        eq(schema.customUnit.key, body.key),
      ),
    )
    .returning();
  if (!updated) fail("not_found", `Custom unit "${body.key}" not found.`);
  return updated;
}

/** `GET /v1/custom-units`. */
export function listCustomUnits(principal: Principal, input: unknown) {
  return operation(
    listCustomUnitsSchema,
    principal,
    input,
    async (tx, body) => ({
      customUnits: (await unitsWithUsage(tx, body.projectId)).map((row) =>
        publicUnit(row.unit),
      ),
    }),
  );
}

/** `POST /v1/custom-units`. */
export function createCustomUnit(principal: Principal, input: unknown) {
  return operation(createCustomUnitSchema, principal, input, async (tx, body) =>
    publicUnit(await insertUnit(tx, body)),
  );
}

/** `PATCH /v1/custom-units/{key}`. */
export function updateCustomUnit(principal: Principal, input: unknown) {
  return operation(updateCustomUnitSchema, principal, input, async (tx, body) =>
    publicUnit(await changeUnit(tx, body)),
  );
}

/** `customUnits.getAll`: the Project's units with their use. */
export function listCustomUnitsInConsole(principal: Principal, input: unknown) {
  return operation(listCustomUnitsSchema, principal, input, async (tx, body) =>
    (await unitsWithUsage(tx, body.projectId)).map(consoleUnit),
  );
}

async function consoleUnitByKey(
  tx: Transaction,
  projectId: string,
  key: string,
) {
  const [row] = await unitsWithUsage(tx, projectId, key);
  if (!row) fail("not_found", `Custom unit "${key}" not found.`);
  return consoleUnit(row);
}

/** `customUnits.create`: the Program editor creates a unit inline. */
export function createCustomUnitInConsole(
  principal: Principal,
  input: unknown,
) {
  return operation(
    createCustomUnitSchema,
    principal,
    input,
    async (tx, body) => {
      await insertUnit(tx, body);
      return consoleUnitByKey(tx, body.projectId, body.key);
    },
  );
}

/** `customUnits.update`. */
export function updateCustomUnitInConsole(
  principal: Principal,
  input: unknown,
) {
  return operation(
    updateCustomUnitSchema,
    principal,
    input,
    async (tx, body) => {
      await changeUnit(tx, body);
      return consoleUnitByKey(tx, body.projectId, body.key);
    },
  );
}

/** `customUnits.remove`: only a unit that no terms use; archive a used unit. */
export function removeCustomUnit(principal: Principal, input: unknown) {
  return operation(
    z.strictObject({
      projectId: listCustomUnitsSchema.shape.projectId,
      key: customUnitKeySchema,
    }),
    principal,
    input,
    async (tx, body) => {
      const unit = await consoleUnitByKey(tx, body.projectId, body.key);
      if (unit.ruleCount > 0)
        fail(
          "conflict",
          `Rules use the custom unit "${body.key}". Archive it instead.`,
        );
      await tx
        .delete(schema.customUnit)
        .where(
          and(
            eq(schema.customUnit.projectId, body.projectId),
            eq(schema.customUnit.id, unit.id),
          ),
        );
      return { key: body.key };
    },
  );
}
