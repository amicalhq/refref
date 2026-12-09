import { describe, expect, it } from "vitest";
import { eventIntakeSchema } from "@refref/api-contracts/v1";
describe("canonical signup contract", () => {
  it("rejects legacy userId and refcode envelopes", () => {
    expect(
      eventIntakeSchema.safeParse({
        type: "signup",
        projectId: "project",
        timestamp: new Date().toISOString(),
        payload: { userId: "actor", refcode: "code" },
      }).success,
    ).toBe(false);
  });
});
