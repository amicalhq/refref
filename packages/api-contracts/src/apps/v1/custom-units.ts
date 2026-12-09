import { z } from "zod";
import {
  createCustomUnitSchema,
  updateCustomUnitShape,
} from "../../v1/custom-units";
import { customUnitKeySchema } from "../../v1/rewards";
import {
  type ConsoleContract,
  consoleDateSchema as date,
  count,
  noInput,
  projectRecord,
  text,
} from "./common";

/**
 * A custom unit of the Project, with where its terms use it.
 * The Program editor edits the same list inline.
 */
const customUnit = z.object({
  ...projectRecord,
  key: customUnitKeySchema,
  name: text,
  namePlural: text,
  archivedAt: date.nullable(),
  ruleCount: count,
  programCount: count,
});

export const customUnitContracts = {
  "customUnits.getAll": { request: noInput, response: z.array(customUnit) },
  "customUnits.create": {
    request: createCustomUnitSchema.omit({ projectId: true }),
    response: customUnit,
  },
  "customUnits.update": {
    // The route path names the key, so the request keeps no refinement; the
    // service checks that the change names a field.
    request: updateCustomUnitShape.omit({ projectId: true }),
    response: customUnit,
  },
  // Only a unit that no terms use can go; a used unit is archived instead.
  "customUnits.remove": {
    request: z.strictObject({ key: customUnitKeySchema }),
    response: z.object({ key: text }),
  },
} satisfies Record<string, ConsoleContract>;
