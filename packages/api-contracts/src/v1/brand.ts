import { hexColorSchema, type WidgetBrand } from "@refref/types";
import { z } from "zod";

/**
 * The Project's brand, as Widget init and capture send it.
 */
export const widgetBrandSchema = z.object({
  name: z.string(),
  logoUrl: z.string().nullable(),
  logoDarkUrl: z.string().nullable(),
  iconUrl: z.string().nullable(),
  color: hexColorSchema.nullable(),
}) satisfies z.ZodType<WidgetBrand>;
