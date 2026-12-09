import { referralIdentifierSchema, referralInstantSchema } from "@refref/types";
import { z } from "zod";
import { customUnitKeySchema, customUnitNameSchema } from "./rewards";

const id = referralIdentifierSchema;

/**
 * A custom unit of a Project: a stable `key` that the
 * operator's product maps, and the names that people read. `namePlural`
 * defaults to `name`.
 */
export const createCustomUnitSchema = z.strictObject({
  projectId: id,
  key: customUnitKeySchema,
  name: customUnitNameSchema,
  namePlural: customUnitNameSchema.optional(),
});

/** Renames or archives a unit. The key names the unit and does not change. */
export const updateCustomUnitShape = z.strictObject({
  projectId: id,
  key: customUnitKeySchema,
  name: customUnitNameSchema.optional(),
  namePlural: customUnitNameSchema.optional(),
  archived: z.boolean().optional(),
});
/** A change must name at least one field. */
const checkCustomUnitChange = (
  value: Partial<z.infer<typeof updateCustomUnitShape>>,
  ctx: z.RefinementCtx,
) => {
  if (
    value.name === undefined &&
    value.namePlural === undefined &&
    value.archived === undefined
  )
    ctx.addIssue({
      code: "custom",
      path: ["name"],
      message: "Give a name, a plural, or archived",
    });
};
export const updateCustomUnitSchema = updateCustomUnitShape.superRefine(
  checkCustomUnitChange,
);

export const listCustomUnitsSchema = z.strictObject({ projectId: id });

/** A custom unit as `/v1` returns it. */
export const customUnitSchema = z.object({
  id: z.string(),
  key: customUnitKeySchema,
  name: z.string(),
  namePlural: z.string(),
  archived: z.boolean(),
  createdAt: referralInstantSchema,
  updatedAt: referralInstantSchema,
});

export type CustomUnit = z.infer<typeof customUnitSchema>;
