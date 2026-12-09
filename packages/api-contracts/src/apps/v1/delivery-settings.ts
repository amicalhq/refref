import { fulfillmentMethods, fulfillmentMethodsByKind } from "@refref/types";
import { z } from "zod";
import {
  type ConsoleContract,
  consoleDateSchema as date,
  id,
  text,
} from "./common";

/**
 * Changes how a Program delivers each benefit kind. Each method is one of
 * the methods of its kind. A change applies to the Rewards that are earned
 * after it.
 */
export const updateDeliverySettingsSchema = z.strictObject({
  projectId: id,
  programId: id,
  cashMethod: z.enum(fulfillmentMethodsByKind.cash).optional(),
  creditMethod: z.enum(fulfillmentMethodsByKind.credit).optional(),
  discountMethod: z.enum(fulfillmentMethodsByKind.discount).optional(),
  customMethod: z.enum(fulfillmentMethodsByKind.custom).optional(),
});

const method = z.enum(fulfillmentMethods);

/**
 * The delivery settings of a Program: the method of each benefit kind, the
 * default of the kind when the Program has no settings (`updatedAt` null),
 * and the methods that the Program can choose for each kind.
 */
const deliverySettings = z.object({
  programId: text,
  cashMethod: method,
  creditMethod: method,
  discountMethod: method,
  customMethod: method,
  options: z.object({
    cash: z.array(method),
    credit: z.array(method),
    discount: z.array(method),
    custom: z.array(method),
  }),
  updatedAt: date.nullable(),
});

export const deliverySettingsContracts = {
  "deliverySettings.get": {
    request: z.strictObject({ programId: id }),
    response: deliverySettings,
  },
  "deliverySettings.update": {
    request: updateDeliverySettingsSchema.omit({ projectId: true }),
    response: deliverySettings,
  },
} satisfies Record<string, ConsoleContract>;
