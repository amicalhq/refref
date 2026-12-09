import { customAlphabet } from "nanoid";

/**
 * The body of an ID: lowercase letters and digits, so an ID reads the same in
 * a URL, a log, and a support message, and a double-click selects all of it.
 */
const alphabet = "0123456789abcdefghijklmnopqrstuvwxyz";

/**
 * Body length by the most IDs that one table can get over RefRef's lifetime.
 * The chance of a collision in one table is about n² / (2 · 36^length); each
 * size keeps it near one in a million at its ceiling. A collision fails the
 * insert on the primary key, and a longer body later needs no migration.
 */
const sizes = {
  /** Configuration rows, at most 100 thousand: 52 bits. */
  config: 10,
  /** Users, Workspaces, Projects, and their accounts, at most 10 million: 67 bits. */
  account: 13,
  /** One or a few rows for each participant, at most 1 billion: 83 bits. */
  participant: 16,
  /** One or more rows for each fact or click, at most 1 trillion: 103 bits. */
  fact: 20,
  /** An ID that is a credential by itself: 129 bits. */
  secret: 25,
} as const;

type Size = keyof typeof sizes;

/**
 * The prefix and size of each entity. A prefix is two or three lowercase
 * letters that are not a language code or a common technical abbreviation.
 */
const ENTITIES = {
  // Config
  program: ["prg", "config"],
  benefitRule: ["bfr", "config"],
  rewardTermsVersion: ["rtv", "config"],
  attributionPolicyVersion: ["apv", "config"],
  programDeliverySettings: ["pds", "config"],
  customUnit: ["cun", "config"],
  sourceNamespace: ["snm", "config"],
  paidHistoryNamespace: ["phs", "config"],
  webhookEndpoint: ["whe", "config"],
  projectSecrets: ["psc", "config"],

  // Account
  user: ["usr", "account"],
  workspace: ["ws", "account"],
  workspaceMember: ["wm", "account"],
  account: ["acc", "account"],
  invitation: ["ivt", "account"],
  apikey: ["aki", "account"],
  project: ["prj", "account"],

  // Participant
  participant: ["pt", "participant"],
  participantRekey: ["prk", "participant"],
  programEnrollment: ["enr", "participant"],
  referralCode: ["rco", "participant"],
  referralLink: ["lk", "participant"],
  referral: ["rf", "participant"],
  referralVoid: ["rfv", "participant"],
  acquisition: ["acq", "participant"],
  identification: ["idn", "participant"],
  reference: ["rfk", "participant"],
  subscription: ["sbn", "participant"],
  subscriptionResource: ["srs", "participant"],
  purchase: ["pur", "participant"],
  purchaseAdjustment: ["pua", "participant"],
  earnedReward: ["erw", "participant"],
  rewardAdjustment: ["rwa", "participant"],
  rewardVoid: ["rvd", "participant"],
  benefitAllowance: ["alw", "participant"],
  benefitCapUsage: ["bcu", "participant"],
  rewardFulfillment: ["rfu", "participant"],
  rewardFulfillmentChange: ["rfh", "participant"],
  paidHistoryEvidence: ["phe", "participant"],
  session: ["ses", "participant"],
  verification: ["vrf", "participant"],
  // The Fastify request id that an API error body gives.
  request: ["rq", "participant"],

  // Fact
  event: ["ev", "fact"],
  touch: ["tc", "fact"],
  conversionAttribution: ["cnv", "fact"],
  rewardEvaluation: ["rwe", "fact"],
  subscriptionFact: ["sfa", "fact"],
  subscriptionFactKey: ["sfk", "fact"],
  intakeReceipt: ["irt", "fact"],
  webhookEvent: ["wev", "fact"],
  webhookDelivery: ["whd", "fact"],
  webhookDeliveryAttempt: ["wha", "fact"],
  rateLimit: ["rlm", "fact"],

  // Secret: a handle ID is the only credential of a browser's referral clicks.
  handle: ["hd", "secret"],
} as const satisfies Record<string, readonly [string, Size]>;

/**
 * Valid entity types for ID generation
 */
export type EntityType = keyof typeof ENTITIES;

const body = customAlphabet(alphabet);

/** Whether a string, for example from an untyped caller, is an entity type. */
const isEntityType = (entityType: string): entityType is EntityType =>
  Object.hasOwn(ENTITIES, entityType);

/**
 * Custom error thrown when an invalid entity type is provided
 */
export class InvalidEntityError extends Error {
  constructor(entityType: string) {
    super(
      `Invalid entity type: ${entityType}. Valid types are: ${Object.keys(ENTITIES).join(", ")}`,
    );
    this.name = "InvalidEntityError";
  }
}

/**
 * Creates a prefixed ID for a given entity type
 *
 * @param entityType - The type of entity to create an ID for
 * @returns A prefixed ID in the format: prefix_body
 * @throws InvalidEntityError if the entity type is not valid
 *
 * @example
 * createId('workspace') // Returns: ws_vsmpzdtjvqjm8
 * createId('project') // Returns: prj_isfxh082amkuk
 */
export function createId(entityType: EntityType): string {
  // Untyped JavaScript callers can pass any string.
  if (!isEntityType(entityType)) throw new InvalidEntityError(entityType);
  const [prefix, size] = ENTITIES[entityType];
  return `${prefix}_${body(sizes[size])}`;
}
