import { z } from "zod";

/**
 * The HTTP status of each code of the RefRef HTTP APIs. A Fastify or Node.js
 * 4xx error keeps its own status with `INVALID_REQUEST`.
 */
export const apiErrorStatus = {
  VALIDATION_ERROR: 400,
  INVALID_REQUEST: 400,
  AUTH_REQUIRED: 401,
  FORBIDDEN: 403,
  ENVIRONMENT_MISMATCH: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  FACTS_CONFLICT: 409,
  UNKNOWN_EVENT_TYPE: 422,
  RATE_LIMIT_EXCEEDED: 429,
  INTERNAL_SERVER_ERROR: 500,
} as const;

/**
 * Every code of the RefRef HTTP APIs: the keys of `apiErrorStatus`. Each
 * namespace (`./apps/v1` and `./v1`) narrows the error body to its own closed
 * subset.
 */
export const apiErrorCodeSchema = z.enum(
  Object.keys(apiErrorStatus) as (keyof typeof apiErrorStatus)[],
);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

/**
 * The codes that the shared error handler of `@refref/utils` sends. The enum
 * of each namespace is these codes and its own codes.
 */
export const apiBaseErrorCodes = [
  "VALIDATION_ERROR",
  "INVALID_REQUEST",
  "NOT_FOUND",
  "RATE_LIMIT_EXCEEDED",
  "INTERNAL_SERVER_ERROR",
] as const satisfies readonly ApiErrorCode[];
export type ApiBaseErrorCode = (typeof apiBaseErrorCodes)[number];

/** One validation issue: its dotted input path and its message. */
export const apiErrorDetailSchema = z.object({
  path: z.string(),
  message: z.string(),
});
export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;

export const apiErrorDetails = (error: z.ZodError): ApiErrorDetail[] =>
  error.issues.map((issue) => ({
    path: issue.path.join("."),
    message: issue.message,
  }));

/**
 * The one error body: `{ error: { code, message, details?, requestId? } }`.
 * `details` holds code-specific context. `requestId` is the Fastify request
 * id. A client reads the fields that it knows and drops the others.
 */
export const apiErrorSchema = z.object({
  error: z.object({
    code: z.string(),
    message: z.string(),
    details: z.unknown().optional(),
    requestId: z.string().optional(),
  }),
});

/**
 * The error body of one namespace: `code` is its closed enum, and `details`
 * lists the field issues.
 */
export const namespaceErrorSchema = <Code extends z.ZodEnum>(code: Code) =>
  apiErrorSchema.extend({
    error: apiErrorSchema.shape.error.extend({
      code,
      details: z.array(apiErrorDetailSchema).optional(),
    }),
  });
