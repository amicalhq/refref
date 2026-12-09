import { z } from "zod";
import {
  apiBaseErrorCodes,
  apiErrorCodeSchema,
  namespaceErrorSchema,
} from "../../error";

/** The path prefix of the Console API in core. */
export const appsV1Prefix = "/apps/v1";

/** The codes of `/apps/v1`. */
export const appsV1ErrorCodeSchema = apiErrorCodeSchema.extract([
  ...apiBaseErrorCodes,
  "AUTH_REQUIRED",
  "FORBIDDEN",
  "ENVIRONMENT_MISMATCH",
  "CONFLICT",
]);
export type AppsV1ErrorCode = z.infer<typeof appsV1ErrorCodeSchema>;

/** The error body of `/apps/v1`. `details` lists the field issues. */
export const appsV1ErrorSchema = namespaceErrorSchema(appsV1ErrorCodeSchema);
