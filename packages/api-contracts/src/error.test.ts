import { describe, expect, it } from "vitest";
import { z } from "zod";
import { appsV1ErrorCodeSchema, appsV1ErrorSchema } from "./apps/v1/error";
import {
  apiBaseErrorCodes,
  apiErrorCodeSchema,
  apiErrorDetails,
  apiErrorSchema,
  apiErrorStatus,
} from "./error";
import { v1ErrorCodeSchema, v1ErrorSchema } from "./v1/error";

const namespaces = [
  ["/apps/v1", appsV1ErrorCodeSchema, appsV1ErrorSchema],
  ["/v1", v1ErrorCodeSchema, v1ErrorSchema],
] as const;
const body = (code: string, details?: unknown) => ({
  error: { code, message: "Refused.", details },
});

describe("API error envelope", () => {
  it("gives each code one 4xx or 5xx status", () => {
    for (const code of apiErrorCodeSchema.options) {
      expect(apiErrorStatus[code], code).toBeGreaterThanOrEqual(400);
      expect(apiErrorStatus[code], code).toBeLessThan(600);
    }
  });

  it("reads the body and drops the fields that it does not name", () => {
    const details = [{ path: "id", message: "Required" }];
    expect(
      apiErrorSchema.parse({
        error: {
          code: "NOT_FOUND",
          message: "Project not found.",
          details,
          requestId: "req_1",
          traceId: "trace",
        },
        status: 404,
      }),
    ).toEqual({
      error: {
        code: "NOT_FOUND",
        message: "Project not found.",
        details,
        requestId: "req_1",
      },
    });
    // The root body accepts a code that a later release adds.
    expect(apiErrorSchema.parse(body("NEW_CODE"))).toEqual({
      error: { code: "NEW_CODE", message: "Refused." },
    });
    expect(apiErrorSchema.safeParse({ error: { code: "X" } }).success).toBe(
      false,
    );
  });

  it("gives each namespace the codes of the shared error handler", () => {
    for (const [namespace, codes] of namespaces)
      for (const code of apiBaseErrorCodes)
        expect(codes.options, namespace).toContain(code);
  });

  it("keeps the codes of each namespace apart", () => {
    for (const code of ["FACTS_CONFLICT", "UNKNOWN_EVENT_TYPE"]) {
      expect(v1ErrorCodeSchema.options).toContain(code);
      expect(appsV1ErrorCodeSchema.options).not.toContain(code);
    }
  });

  it("refuses a code outside the enum of the namespace", () => {
    expect(appsV1ErrorSchema.safeParse(body("CONFLICT")).success).toBe(true);
    expect(appsV1ErrorSchema.safeParse(body("FACTS_CONFLICT")).success).toBe(
      false,
    );
    expect(v1ErrorSchema.safeParse(body("FACTS_CONFLICT")).success).toBe(true);
    for (const [namespace, , schema] of namespaces)
      expect(schema.safeParse(body("not_found")).success, namespace).toBe(
        false,
      );
  });

  it("gives field issues in details", () => {
    for (const [namespace, , schema] of namespaces) {
      expect(
        schema.safeParse(
          body("VALIDATION_ERROR", [
            { path: "terms.rateBps", message: "Too big" },
          ]),
        ).success,
        namespace,
      ).toBe(true);
      expect(
        schema.safeParse(body("VALIDATION_ERROR", { path: "id" })).success,
        namespace,
      ).toBe(false);
    }
  });

  it("names each field issue by its dotted input path", () => {
    const { error } = z
      .strictObject({ coverage: z.object({ keys: z.array(z.string()) }) })
      .safeParse({ coverage: { keys: ["a", 1] }, extra: true });
    expect(error && apiErrorDetails(error)).toEqual([
      {
        path: "coverage.keys.1",
        message: "Invalid input: expected string, received number",
      },
      { path: "", message: 'Unrecognized key: "extra"' },
    ]);
  });
});
