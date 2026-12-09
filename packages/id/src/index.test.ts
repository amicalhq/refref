import { describe, expect, it } from "vitest";
import { createId, InvalidEntityError, type EntityType } from "./index.js";

// The ID contract: the prefix and body length of every entity type. The
// `Record` type fails the type check when an entity type is missing here.
const expected: Record<EntityType, [string, number]> = {
  program: ["prg", 10],
  benefitRule: ["bfr", 10],
  rewardTermsVersion: ["rtv", 10],
  attributionPolicyVersion: ["apv", 10],
  programDeliverySettings: ["pds", 10],
  customUnit: ["cun", 10],
  sourceNamespace: ["snm", 10],
  paidHistoryNamespace: ["phs", 10],
  webhookEndpoint: ["whe", 10],
  projectSecrets: ["psc", 10],
  user: ["usr", 13],
  workspace: ["ws", 13],
  workspaceMember: ["wm", 13],
  account: ["acc", 13],
  invitation: ["ivt", 13],
  apikey: ["aki", 13],
  project: ["prj", 13],
  participant: ["pt", 16],
  participantRekey: ["prk", 16],
  programEnrollment: ["enr", 16],
  referralCode: ["rco", 16],
  referralLink: ["lk", 16],
  referral: ["rf", 16],
  referralVoid: ["rfv", 16],
  acquisition: ["acq", 16],
  identification: ["idn", 16],
  reference: ["rfk", 16],
  subscription: ["sbn", 16],
  subscriptionResource: ["srs", 16],
  purchase: ["pur", 16],
  purchaseAdjustment: ["pua", 16],
  earnedReward: ["erw", 16],
  rewardAdjustment: ["rwa", 16],
  rewardVoid: ["rvd", 16],
  benefitAllowance: ["alw", 16],
  benefitCapUsage: ["bcu", 16],
  rewardFulfillment: ["rfu", 16],
  rewardFulfillmentChange: ["rfh", 16],
  paidHistoryEvidence: ["phe", 16],
  session: ["ses", 16],
  verification: ["vrf", 16],
  request: ["rq", 16],
  event: ["ev", 20],
  touch: ["tc", 20],
  conversionAttribution: ["cnv", 20],
  rewardEvaluation: ["rwe", 20],
  subscriptionFact: ["sfa", 20],
  subscriptionFactKey: ["sfk", 20],
  intakeReceipt: ["irt", 20],
  webhookEvent: ["wev", 20],
  webhookDelivery: ["whd", 20],
  webhookDeliveryAttempt: ["wha", 20],
  rateLimit: ["rlm", 20],
  handle: ["hd", 25],
};

const prefixes = Object.values(expected).map(([prefix]) => prefix);

describe("@refref/id", () => {
  describe("createId", () => {
    it.each(Object.entries(expected))(
      "creates a %s ID with its prefix and body length",
      (entityType, [prefix, length]) => {
        expect(createId(entityType as EntityType)).toMatch(
          new RegExp(`^${prefix}_[a-z0-9]{${length}}$`),
        );
      },
    );

    it("gives every entity type its own prefix", () => {
      expect(new Set(prefixes).size).toBe(prefixes.length);
    });

    it("uses no prefix that other systems commonly use, or a locale", () => {
      for (const taken of ["sub", "evt", "src", "in", "pdl", "sb", "en"])
        expect(prefixes).not.toContain(taken);
    });

    it("gives a handle, the bearer ID of a browser, at least 128 bits", () => {
      const body = createId("handle").slice("hd_".length);
      expect(body.length * Math.log2(36)).toBeGreaterThanOrEqual(128);
    });

    it("should create unique IDs", () => {
      const ids = new Set<string>();
      for (let i = 0; i < 10_000; i++) ids.add(createId("program"));
      expect(ids.size).toBe(10_000);
    });

    it("should throw InvalidEntityError for invalid entity types", () => {
      expect(() => createId("invalid" as EntityType)).toThrow(
        InvalidEntityError,
      );
      // An inherited property is not an entity type.
      for (const inherited of ["toString", "constructor", "__proto__"])
        expect(() => createId(inherited as EntityType)).toThrow(
          InvalidEntityError,
        );
    });
  });

  describe("InvalidEntityError", () => {
    it("should have correct error message", () => {
      const error = new InvalidEntityError("invalid");

      expect(error.message).toContain("Invalid entity type: invalid");
      expect(error.message).toContain("Valid types are:");
      expect(error.name).toBe("InvalidEntityError");
    });

    it("should list all valid entity types in error message", () => {
      const error = new InvalidEntityError("test");
      for (const type of Object.keys(expected))
        expect(error.message).toContain(type);
    });
  });
});
