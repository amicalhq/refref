import { z } from "zod";
import {
  apiBaseErrorCodes,
  apiErrorCodeSchema,
  namespaceErrorSchema,
} from "../error";

/** The codes of the product API `/v1` and of the redirect service. */
export const v1ErrorCodeSchema = apiErrorCodeSchema.extract([
  ...apiBaseErrorCodes,
  "AUTH_REQUIRED",
  "FORBIDDEN",
  "ENVIRONMENT_MISMATCH",
  "CONFLICT",
  "FACTS_CONFLICT",
  "UNKNOWN_EVENT_TYPE",
]);
export type V1ErrorCode = z.infer<typeof v1ErrorCodeSchema>;

/** The error body of `/v1` and the redirect service. `details` lists the field issues. */
export const v1ErrorSchema = namespaceErrorSchema(v1ErrorCodeSchema);
