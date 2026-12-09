import { sql, type SQLWrapper } from "drizzle-orm";
import {
  integer,
  bigint,
  customType,
  pgTable,
  timestamp,
  text,
  boolean,
  jsonb,
  unique,
  index,
  uniqueIndex,
  check,
  foreignKey,
  type PgTableExtraConfigValue,
} from "drizzle-orm/pg-core";
import { createId, type EntityType } from "@refref/id";
import {
  androidPackageNameMaxLength,
  androidPackageNamePattern,
  appStoreIdPattern,
  adjustmentKinds,
  anchorBases,
  anchorStates,
  attributionOutcomes,
  attributionReasons,
  beneficiaryRoles,
  benefitKinds,
  calculations,
  commencementPhases,
  customUnitKeyPattern,
  durationModes,
  evaluationOutcomes,
  eventProcessingReasons,
  eventTypes,
  fulfillmentMethods,
  fulfillmentMethodsByKind,
  fulfillmentReasons,
  fulfillmentStatuses,
  handleKinds,
  touchKinds,
  eventTypePattern,
  participantKinds,
  preservationModes,
  processingStates,
  programKinds,
  programStatuses,
  projectEnvironments,
  purchaseAdjustmentProcessingReasons,
  refundPolicies,
  resourceTypes,
  webhookApiVersions,
  webhookEventTypes,
  roundingPolicies,
  rulePurposes,
  selectionModes,
  subscriptionFactKinds,
  subscriptionFactProcessingReasons,
  subscriptionOriginStates,
  voidReasonCodes,
  webhookDeliveryStates,
  webhookFulfillmentModes,
  type ProgramConfigV1Type,
  type SystemPrincipal,
} from "@refref/types";
import type {
  EventIntake,
  SubscriptionFactIntake,
  PaidHistoryEvidenceIntake,
  WebhookEvent,
} from "@refref/api-contracts/v1";

// Base table for common fields
export const baseFields = (entityType: EntityType) => {
  return {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId(entityType)),
    createdAt: timestamp("created_at")
      .notNull()
      .default(sql`now()`),
    updatedAt: timestamp("updated_at")
      .notNull()
      .default(sql`now()`),
  };
};

export const user = pgTable("user", {
  ...baseFields("user"),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text("image"),
  // The Workspace that the user made active last. Only the Better Auth hooks
  // of @refref/auth write it.
  lastActiveOrganizationId: text("last_active_organization_id"),
});

export const session = pgTable("session", {
  ...baseFields("session"),
  expiresAt: timestamp("expires_at").notNull(),
  token: text("token").notNull().unique(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
});

export const account = pgTable(
  "account",
  {
    ...baseFields("account"),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
  },
  (table) => [
    unique("account_provider_identity_unique").on(
      table.providerId,
      table.accountId,
    ),
  ],
);

export const verification = pgTable("verification", {
  ...baseFields("verification"),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
});

/**
 * The rate-limit counts of Better Auth (`rateLimit.storage: "database"`), so
 * every core instance shares them. Better Auth reads and writes it, and
 * deletes the rows of past windows.
 */
export const rateLimit = pgTable(
  "rate_limit",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => createId("rateLimit")),
    key: text("key").notNull().unique(),
    count: integer("count").notNull(),
    // Milliseconds since the epoch, as Better Auth writes it.
    lastRequest: bigint("last_request", { mode: "number" }).notNull(),
  },
  // Better Auth deletes the rows of past windows by `last_request`.
  (table) => [index("rate_limit_last_request_idx").on(table.lastRequest)],
);

/**
 * The fixed-window counts of the RefRef request limits: the
 * `@fastify/rate-limit` store of core and `apps/api`. `consumeRequestLimit`
 * counts a request in one statement, so every instance shares the counts.
 * Core deletes the rows of past windows.
 */
export const requestLimit = pgTable(
  "request_limit",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true }).notNull(),
  },
  (table) => [index("request_limit_reset_at_idx").on(table.resetAt)],
);

export const workspace = pgTable("workspace", {
  ...baseFields("workspace"),
  name: text("name").notNull(),
  slug: text("slug").unique(),
  logo: text("logo"),
  metadata: text("metadata"),
});

export const workspaceMember = pgTable(
  "workspace_member",
  {
    ...baseFields("workspaceMember"),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text("role").notNull(),
  },
  (table) => [
    uniqueIndex("workspace_member_workspace_id_user_id_unique").on(
      table.workspaceId,
      table.userId,
    ),
  ],
);

/**
 * A value set of `@refref/types` as a SQL `IN` list. Most columns rely on the
 * TypeScript `enum` and the Zod contracts alone; a CHECK spells out a set only
 * where a foreign key pins the literal or a writer bypasses the contracts.
 */
const sqlList = (values: readonly string[]) =>
  sql.raw(values.map((value) => `'${value}'`).join(", "));
/** A check that a column matches a pattern of `@refref/types`. */
const patternCheck = (column: SQLWrapper, pattern: RegExp) =>
  sql`${column} ~ ${sql.raw(`'${pattern.source}'`)}`;
/**
 * The format of an event type: an open identifier, so a
 * tenant-defined `custom_` type needs no migration. The services keep the
 * `custom_` prefix rule and the unknown-type policy.
 */
const eventTypeCheck = (column: SQLWrapper) =>
  patternCheck(column, eventTypePattern);
/** The pattern of one event type without its anchors, for a list of types. */
const eventTypeFormat = eventTypePattern.source.slice(1, -1);

// The guards migration freezes `workspaceId`, `slug`, `environment`, and
// `liveProjectId` (guard_project_boundary), requires a Live target, and
// requires a Sandbox for each Live Project.
export const project = pgTable(
  "project",
  {
    ...baseFields("project"),
    workspaceId: text("workspace_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "restrict" }),
    environment: text("environment", { enum: projectEnvironments }).notNull(),
    // Set only on a Sandbox: its Live Project in the same Workspace.
    liveProjectId: text("live_project_id").unique(
      "project_live_project_id_unique",
    ),
    name: text("name").notNull(),
    // First path segment of a vanity link; the referral link slug format.
    slug: text("slug").notNull().unique(),
    // The brand of the Project: the logo for light and for
    // dark backgrounds, a square icon, and the brand color. The Live Project
    // and its Sandbox share it.
    logo: text("logo"),
    logoDark: text("logo_dark"),
    icon: text("icon"),
    brandColor: text("brand_color"),
    // A rejected referral arrival redirects here. A product
    // without a website has none.
    url: text("url"),
    // The Project's app: its Google Play package and App
    // Store ID, and whether the landing script sends a phone on a referral
    // arrival to the store with the browser's handle. Each Project keeps its
    // own, so a Sandbox can name a test build.
    playPackageName: text("play_package_name"),
    appStoreId: text("app_store_id"),
    androidRedirect: boolean("android_redirect").notNull().default(false),
    iosInterstitial: boolean("ios_interstitial").notNull().default(false),
    metadata: text("metadata"),
    // The event types whose first fact with an eligible touch creates a
    // referral.
    qualifyingEventTypes: text("qualifying_event_types")
      .array()
      .notNull()
      .default(sql`ARRAY[${sqlList(eventTypes)}]::text[]`),
  },
  (table) => [
    check(
      "project_slug_check",
      sql`${table.slug} ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' AND length(${table.slug}) <= 128`,
    ),
    // A coarse guard; Console input validates the complete HTTP(S) URL.
    check(
      "project_url_check",
      sql`${table.url} ~ '^https?://[^/?#[:space:]]+'`,
    ),
    check(
      "project_brand_color_check",
      sql`${table.brandColor} ~ '^#[0-9A-Fa-f]{6}$'`,
    ),
    check(
      "project_play_package_name_check",
      sql`${patternCheck(table.playPackageName, androidPackageNamePattern)} AND length(${table.playPackageName}) <= ${sql.raw(String(androidPackageNameMaxLength))}`,
    ),
    check(
      "project_app_store_id_check",
      patternCheck(table.appStoreId, appStoreIdPattern),
    ),
    // A switch needs the identifier of its store.
    check(
      "project_android_redirect_check",
      sql`NOT ${table.androidRedirect} OR ${table.playPackageName} IS NOT NULL`,
    ),
    check(
      "project_ios_interstitial_check",
      sql`NOT ${table.iosInterstitial} OR ${table.appStoreId} IS NOT NULL`,
    ),
    check(
      "project_live_project_check",
      sql`(${table.environment} = 'sandbox') = (${table.liveProjectId} IS NOT NULL)`,
    ),
    // At least one type, each in the format of an event type. No type
    // contains the comma, so the comma list has one item for each type.
    check(
      "project_qualifying_event_types_check",
      sql`cardinality(${table.qualifyingEventTypes}) > 0 AND array_position(${table.qualifyingEventTypes}, NULL) IS NULL AND strpos(array_to_string(${table.qualifyingEventTypes}, ''), ',') = 0 AND array_to_string(${table.qualifyingEventTypes}, ',') ~ ${sql.raw(`'^${eventTypeFormat}(,${eventTypeFormat})*$'`)}`,
    ),
    // The target of a Sandbox's Live Project reference.
    unique("project_workspace_id_id_unique").on(table.workspaceId, table.id),
    foreignKey({
      columns: [table.workspaceId, table.liveProjectId],
      foreignColumns: [table.workspaceId, table.id],
      name: "project_live_project_fk",
    }).onDelete("restrict"),
    // Lists a Workspace's Projects: the Projects page, the selector, and
    // the Console root default.
    index("project_workspace_id_idx").on(table.workspaceId),
  ],
);

export const invitation = pgTable("invitation", {
  ...baseFields("invitation"),
  organizationId: text("organization_id").references(() => workspace.id, {
    onDelete: "cascade",
  }),
  email: text("email").notNull(),
  role: text("role"),
  status: text("status").notNull(),
  expiresAt: timestamp("expires_at").notNull(),
  inviterId: text("inviter_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const apikey = pgTable(
  "apikey",
  {
    ...baseFields("apikey"),
    name: text("name"),
    start: text("start"),
    prefix: text("prefix"),
    key: text("key").notNull(),
    // Workspace-owned keys: Better Auth apiKey `references: "organization"`.
    referenceId: text("reference_id")
      .notNull()
      .references(() => workspace.id, { onDelete: "cascade" }),
    // The key's environment: the Better Auth key configuration that created
    // it (@refref/auth). Better Auth cannot change it.
    configId: text("config_id", { enum: projectEnvironments }).notNull(),
    refillInterval: integer("refill_interval"),
    refillAmount: integer("refill_amount"),
    lastRefillAt: timestamp("last_refill_at"),
    enabled: boolean("enabled"),
    rateLimitEnabled: boolean("rate_limit_enabled"),
    rateLimitTimeWindow: integer("rate_limit_time_window"),
    rateLimitMax: integer("rate_limit_max"),
    requestCount: integer("request_count"),
    remaining: integer("remaining"),
    lastRequest: timestamp("last_request"),
    expiresAt: timestamp("expires_at"),
    permissions: text("permissions"),
    metadata: text("metadata"),
  },
  (table) => [
    // Better Auth finds a key by its hash on each API request, and lists the
    // keys of a Workspace in the Console.
    index("apikey_key_idx").on(table.key),
    index("apikey_reference_id_idx").on(table.referenceId),
    // Better Auth writes `configId` through its own adapter, so the database
    // keeps this word CHECK.
    check(
      "apikey_config_id_check",
      sql`${table.configId} IN (${sqlList(projectEnvironments)})`,
    ),
  ],
);

export const program = pgTable(
  "program",
  {
    ...baseFields("program"),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    // What the Program is about decides the roles of its rules: a referral
    // Program has a referrer and a referee, a loyalty
    // Program has the subject of each Event.
    kind: text("kind", { enum: programKinds }).notNull().default("referral"),
    name: text("name").notNull(),
    // The lifecycle: a new Program is a draft. Publication sets
    // startDate, and End sets endDate; `programActiveAt` reads all three.
    status: text("status", { enum: programStatuses })
      .notNull()
      .default("draft"),
    startDate: timestamp("start_date"),
    endDate: timestamp("end_date"),
    config: jsonb("config").$type<ProgramConfigV1Type>(),
  },
  (table) => [
    unique("program_project_id_id_unique").on(table.projectId, table.id),
    // The target of benefit_rule_program_kind_fk.
    unique("program_project_id_id_kind_unique").on(
      table.projectId,
      table.id,
      table.kind,
    ),
  ],
);

// Domain records use UTC instants and Project-scoped identity references.
const identityFields = (entityType: EntityType) => ({
  ...baseFields(entityType),
  createdAt: timestamp("created_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
  projectId: text("project_id")
    .notNull()
    .references(() => project.id, { onDelete: "restrict" }),
});

// A stored actor is `<kind>:<id>`. It has no foreign key, so it
// survives a deleted user or a revoked API key. TypeScript keeps the closed set
// of system names; the CHECK accepts any lowercase name.
export type PrincipalRef =
  `user:${string}` | `api_key:${string}` | `system:${SystemPrincipal}`;

const principalRefCheck = (value: SQLWrapper) =>
  sql`${value} ~ '^(user|api_key):\\S+$|^system:[a-z_]+$'`;

/**
 * Who created a participant row, and through which operation. The participant
 * service writes it at insert, and no service changes it.
 */
type ParticipantProvenance = {
  principal: PrincipalRef;
  operation: string;
};

// Every external party of a Project, an individual or a group. The tenant
// names it by `(kind, externalId)`. The guards migration freezes `kind` and
// lets only a participant_rekey row change `externalId`.
export const participant = pgTable(
  "participant",
  {
    ...identityFields("participant"),
    kind: text("kind", { enum: participantKinds }).notNull(),
    externalId: text("external_id").notNull(),
    name: text("name"),
    email: text("email"),
    provenance: jsonb("provenance").$type<ParticipantProvenance>().notNull(),
  },
  // The external key is a partial unique index, so it is not a foreign-key
  // target: an update of the column takes a FOR NO KEY UPDATE row lock.
  (table) => [
    unique("participant_project_id_id_unique").on(table.projectId, table.id),
    // The target of participant_rekey_participant_fk. The guards migration
    // freezes `kind`, so this key adds no lock conflict to an update.
    unique("participant_project_id_id_kind_unique").on(
      table.projectId,
      table.id,
      table.kind,
    ),
    uniqueIndex("participant_external_unique")
      .on(table.projectId, table.kind, table.externalId)
      .where(sql`${table.externalId} IS NOT NULL`),
    // The Console lists of participants and referrers, newest first.
    index("participant_project_created_idx").on(
      table.projectId,
      table.createdAt.desc().nullsFirst(),
      table.id,
    ),
  ],
);

// A rename of a participant. `participant.externalId` holds
// the current ID; each row retires one previous ID, and the retired ID keeps
// resolving to the same participant. The guards migration lets the participant
// guard change an external ID only with its row, and keeps the live and
// retired IDs of a Project and kind apart. Append-only.
export const participantRekey = pgTable(
  "participant_rekey",
  {
    ...identityFields("participantRekey"),
    participantId: text("participant_id").notNull(),
    kind: text("kind", { enum: participantKinds }).notNull(),
    previousExternalId: text("previous_external_id").notNull(),
    newExternalId: text("new_external_id").notNull(),
    principal: text("principal").$type<PrincipalRef>().notNull(),
  },
  (table) => [
    // A retired ID is never used again in its Project and kind.
    unique("participant_rekey_previous_unique").on(
      table.projectId,
      table.kind,
      table.previousExternalId,
    ),
    // The participant and its kind; `kind` cannot change.
    foreignKey({
      columns: [table.projectId, table.participantId, table.kind],
      foreignColumns: [participant.projectId, participant.id, participant.kind],
      name: "participant_rekey_participant_fk",
    }).onDelete("restrict"),
    check(
      "participant_rekey_ids_check",
      sql`${table.previousExternalId} <> ${table.newExternalId} AND length(btrim(${table.newExternalId})) > 0`,
    ),
    check(
      "participant_rekey_principal_check",
      principalRefCheck(table.principal),
    ),
    // The renames of a participant.
    index("participant_rekey_participant_idx").on(
      table.projectId,
      table.participantId,
    ),
  ],
);

export const programEnrollment = pgTable(
  "program_enrollment",
  {
    ...identityFields("programEnrollment"),
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull(),
    endsAt: timestamp("ends_at", { withTimezone: true }),
  },
  (table) => [
    unique("program_enrollment_source_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.programId,
    ),
    unique("program_enrollment_project_id_id_unique").on(
      table.projectId,
      table.id,
    ),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "program_enrollment_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.programId],
      foreignColumns: [program.projectId, program.id],
      name: "program_enrollment_program_fk",
    }).onDelete("restrict"),
    check(
      "program_enrollment_interval_check",
      sql`${table.endsAt} IS NULL OR ${table.endsAt} > ${table.startsAt}`,
    ),
    // One open enrollment for each participant and Program; a participant can
    // hold enrollments in several Programs at
    // once. The overlap exclusion per Program and the immutable identity
    // guards are in the foundation SQL migration: Drizzle cannot express them.
    uniqueIndex("program_enrollment_one_open_unique")
      .on(table.projectId, table.participantId, table.programId)
      .where(sql`${table.endsAt} IS NULL`),
  ],
);

export const sourceNamespace = pgTable(
  "source_namespace",
  {
    ...identityFields("sourceNamespace"),
    provider: text("provider").notNull(),
    accountKey: text("account_key").notNull(),
  },
  // A namespace has the environment of its Project.
  (table) => [
    unique("source_namespace_project_id_id_unique").on(
      table.projectId,
      table.id,
    ),
    unique("source_namespace_business_source_unique").on(
      table.projectId,
      table.provider,
      table.accountKey,
    ),
  ],
);

// Canonical intake records.
export type IntakeJsonValue =
  | string
  | number
  | boolean
  | null
  | IntakeJsonValue[]
  | { [key: string]: IntakeJsonValue };
export type IntakeJsonObject = { [key: string]: IntakeJsonValue };

type ProcessingReasons = readonly [string, ...string[]];
/** `reasons` is the table's list from `@refref/types`. */
const processingFields = <const Reasons extends ProcessingReasons>(
  reasons: Reasons,
) => ({
  processingState: text("processing_state", { enum: processingStates })
    .notNull()
    .default("pending"),
  processingReason: text("processing_reason", { enum: reasons }),
  attemptCount: integer("attempt_count").notNull().default(0),
  nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
    .notNull()
    .defaultNow(),
});
/** A pending item has a reason from its table's list; a complete item has none. */
const processingReasonCheck = (
  table: { processingState: SQLWrapper; processingReason: SQLWrapper },
  reasons: ProcessingReasons,
) =>
  sql`(${table.processingState} = 'complete' AND ${table.processingReason} IS NULL) OR (${table.processingState} = 'pending' AND ${table.processingReason} IS NOT NULL AND ${table.processingReason} IN (${sqlList(reasons)}))`;

// The expression that verifyPurchaseResource in @refref/referral filters on.
const providerSubscriptionId = (facts: SQLWrapper) =>
  sql`(${facts}->'purchase'->>'externalProviderSubscriptionId')`;

export const event = pgTable(
  "event",
  {
    ...identityFields("event"),
    // The participant of the Event, as the tenant names it; the referee when
    // the Event binds a Referral.
    participantId: text("participant_id").notNull(),
    // `signup`, `purchase`, or a tenant-defined `custom_` type.
    type: text("type").notNull(),
    // The individual who acted, if the tenant names one.
    actorParticipantId: text("actor_participant_id"),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    sourceEventId: text("source_event_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    normalizedFacts: jsonb("normalized_facts").$type<EventIntake>().notNull(),
    factsHash: text("facts_hash").notNull(),
    // The type was in `project.qualifyingEventTypes` at the intake, so the
    // Event can create a referral: each fact is decided with the list of its
    // arrival.
    qualifying: boolean("qualifying").notNull(),
    ...processingFields(eventProcessingReasons),
  },
  (table) => [
    unique("event_project_id_unique").on(table.projectId, table.id),
    unique("event_binding_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.occurredAt,
    ),
    unique("event_participant_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("event_purchase_target_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.sourceNamespaceId,
      table.type,
      table.occurredAt,
    ),
    unique("event_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.sourceEventId,
    ),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "event_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "event_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.actorParticipantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "event_actor_fk",
    }).onDelete("restrict"),
    check("event_type_check", eventTypeCheck(table.type)),
    // A participant has one signup.
    uniqueIndex("event_signup_unique")
      .on(table.projectId, table.participantId)
      .where(sql`${table.type} = 'signup'`),
    check("event_processing_check", sql`${table.attemptCount} >= 0`),
    check(
      "event_processing_reason_check",
      processingReasonCheck(table, eventProcessingReasons),
    ),
    index("event_pending_idx")
      .on(table.nextAttemptAt, table.id)
      .where(sql`${table.processingState} = 'pending'`),
    // The per-participant attribution pass and its wakes.
    index("event_participant_pending_idx")
      .on(table.projectId, table.participantId)
      .where(sql`${table.processingState} = 'pending'`),
    // The newest Events of a participant on its Console page.
    index("event_participant_created_idx").on(
      table.projectId,
      table.participantId,
      table.createdAt.desc().nullsFirst(),
      table.id,
    ),
    // A new provider resource mapping checks the purchases that name it.
    index("event_provider_subscription_idx")
      .on(providerSubscriptionId(table.normalizedFacts))
      .where(sql`${providerSubscriptionId(table.normalizedFacts)} IS NOT NULL`),
  ],
);

export const subscription = pgTable(
  "subscription",
  {
    ...identityFields("subscription"),
    participantId: text("participant_id").notNull(),
    // The namespace of the Subscription's first fact: the
    // same external ID in another namespace is another Subscription.
    sourceNamespaceId: text("source_namespace_id").notNull(),
    externalSubscriptionId: text("external_subscription_id").notNull(),
    commencedAt: timestamp("commenced_at", { withTimezone: true }),
    startFactId: text("start_fact_id"),
    startFactKind: text("start_fact_kind", { enum: ["subscription.started"] })
      .notNull()
      .default("subscription.started"),
    originReferralId: text("origin_referral_id"),
    originPolicyVersionId: text("origin_policy_version_id"),
    originReason: text("origin_reason", { enum: attributionReasons }),
    originInputs: jsonb("origin_inputs").$type<IntakeJsonObject>(),
    originState: text("origin_state", { enum: subscriptionOriginStates })
      .notNull()
      .default("unresolved"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("subscription_project_id_unique").on(table.projectId, table.id),
    unique("subscription_participant_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("subscription_external_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.externalSubscriptionId,
    ),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "subscription_source_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "subscription_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.startFactId,
        table.participantId,
        table.id,
        table.startFactKind,
        table.commencedAt,
      ],
      foreignColumns: [
        subscriptionFact.projectId,
        subscriptionFact.id,
        subscriptionFact.participantId,
        subscriptionFact.subscriptionId,
        subscriptionFact.kind,
        subscriptionFact.occurredAt,
      ],
      name: "subscription_start_fact_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.originReferralId, table.participantId],
      foreignColumns: [
        referral.projectId,
        referral.id,
        referral.refereeParticipantId,
      ],
      name: "subscription_origin_referral_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.originPolicyVersionId],
      foreignColumns: [
        attributionPolicyVersion.projectId,
        attributionPolicyVersion.id,
      ],
      name: "subscription_origin_policy_fk",
    }).onDelete("restrict"),
    check(
      "subscription_start_kind_check",
      sql`${table.startFactKind} = 'subscription.started'`,
    ),
    check(
      "subscription_origin_check",
      sql`(${table.originState} = 'unresolved' AND ${table.startFactId} IS NULL AND ${table.commencedAt} IS NULL AND ${table.originReferralId} IS NULL AND ${table.originPolicyVersionId} IS NULL AND ${table.originReason} IS NULL AND ${table.originInputs} IS NULL)
        OR (${table.originState} IN ('attributed', 'unattributed') AND ${table.startFactId} IS NOT NULL AND ${table.commencedAt} IS NOT NULL AND ${table.originReason} IS NOT NULL AND ${table.originInputs} IS NOT NULL
          AND ((${table.originState} = 'attributed' AND ${table.originReferralId} IS NOT NULL AND ${table.originPolicyVersionId} IS NOT NULL) OR (${table.originState} = 'unattributed' AND ${table.originReferralId} IS NULL)))`,
    ),
  ],
);

export const subscriptionFact = pgTable(
  "subscription_fact",
  {
    ...identityFields("subscriptionFact"),
    // The participant of the fact: the participant of its Subscription.
    participantId: text("participant_id").notNull(),
    subscriptionId: text("subscription_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    sourceFactId: text("source_fact_id").notNull(),
    kind: text("kind", { enum: subscriptionFactKinds }).notNull(),
    commencementPhase: text("commencement_phase", {
      enum: commencementPhases,
    }),
    actorParticipantId: text("actor_participant_id"),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    normalizedFacts: jsonb("normalized_facts")
      .$type<SubscriptionFactIntake>()
      .notNull(),
    factsHash: text("facts_hash").notNull(),
    // A commencement received while `purchase` was in
    // `project.qualifyingEventTypes`, so it can create a referral. False for
    // the other kinds.
    qualifying: boolean("qualifying").notNull(),
    ...processingFields(subscriptionFactProcessingReasons),
  },
  (table) => [
    unique("subscription_fact_project_id_unique").on(table.projectId, table.id),
    unique("subscription_fact_binding_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.occurredAt,
    ),
    unique("subscription_fact_start_target_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.subscriptionId,
      table.kind,
      table.occurredAt,
    ),
    unique("subscription_fact_participant_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("subscription_fact_subscription_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.subscriptionId,
    ),
    unique("subscription_fact_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.sourceFactId,
    ),
    uniqueIndex("subscription_fact_commencement_unique")
      .on(table.projectId, table.subscriptionId)
      .where(sql`${table.kind} = 'subscription.started'`),
    foreignKey({
      columns: [table.projectId, table.subscriptionId, table.participantId],
      foreignColumns: [
        subscription.projectId,
        subscription.id,
        subscription.participantId,
      ],
      name: "subscription_fact_subscription_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "subscription_fact_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.actorParticipantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "subscription_fact_actor_fk",
    }).onDelete("restrict"),
    check(
      "subscription_fact_commencement_check",
      sql`(${table.kind} = 'subscription.started' AND ${table.commencementPhase} IS NOT NULL AND ${table.commencementPhase} IN (${sqlList(commencementPhases)})) OR (${table.kind} <> 'subscription.started' AND ${table.commencementPhase} IS NULL)`,
    ),
    check(
      "subscription_fact_processing_check",
      sql`${table.attemptCount} >= 0`,
    ),
    check(
      "subscription_fact_processing_reason_check",
      processingReasonCheck(table, subscriptionFactProcessingReasons),
    ),
    index("subscription_fact_pending_idx")
      .on(table.nextAttemptAt, table.id)
      .where(sql`${table.processingState} = 'pending'`),
    // The per-participant attribution pass.
    index("subscription_fact_participant_pending_idx")
      .on(table.projectId, table.participantId)
      .where(sql`${table.processingState} = 'pending'`),
  ],
);

// Every namespace fact key is reserved, including aliases of one commencement.
export const subscriptionFactKey = pgTable(
  "subscription_fact_key",
  {
    ...identityFields("subscriptionFactKey"),
    participantId: text("participant_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    sourceFactId: text("source_fact_id").notNull(),
    subscriptionFactId: text("subscription_fact_id").notNull(),
    factsHash: text("facts_hash").notNull(),
  },
  (table) => [
    unique("subscription_fact_key_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.sourceFactId,
    ),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "subscription_fact_key_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.subscriptionFactId, table.participantId],
      foreignColumns: [
        subscriptionFact.projectId,
        subscriptionFact.id,
        subscriptionFact.participantId,
      ],
      name: "subscription_fact_key_target_fk",
    }).onDelete("restrict"),
  ],
);

export const subscriptionResource = pgTable(
  "subscription_resource",
  {
    ...identityFields("subscriptionResource"),
    participantId: text("participant_id").notNull(),
    subscriptionId: text("subscription_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    externalProviderSubscriptionId: text(
      "external_provider_subscription_id",
    ).notNull(),
    mappingFactId: text("mapping_fact_id").notNull(),
  },
  (table) => [
    unique("subscription_resource_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.externalProviderSubscriptionId,
    ),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "subscription_resource_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.subscriptionId, table.participantId],
      foreignColumns: [
        subscription.projectId,
        subscription.id,
        subscription.participantId,
      ],
      name: "subscription_resource_subscription_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.mappingFactId,
        table.participantId,
        table.subscriptionId,
      ],
      foreignColumns: [
        subscriptionFact.projectId,
        subscriptionFact.id,
        subscriptionFact.participantId,
        subscriptionFact.subscriptionId,
      ],
      name: "subscription_resource_mapping_fact_fk",
    }).onDelete("restrict"),
  ],
);

export const purchase = pgTable(
  "purchase",
  {
    ...identityFields("purchase"),
    eventId: text("event_id").notNull(),
    eventType: text("event_type", { enum: ["purchase"] })
      .notNull()
      .default("purchase"),
    participantId: text("participant_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    resourceType: text("resource_type", { enum: resourceTypes }).notNull(),
    externalResourceId: text("external_resource_id").notNull(),
    subscriptionId: text("subscription_id"),
    paidAt: timestamp("paid_at", { withTimezone: true }).notNull(),
    currency: text("currency").notNull(),
    currencyExponent: integer("currency_exponent").notNull(),
    paidAmountMinor: bigint("paid_amount_minor", { mode: "bigint" }).notNull(),
    taxMinor: bigint("tax_minor", { mode: "bigint" }).notNull(),
    commissionableAmountMinor: bigint("commissionable_amount_minor", {
      mode: "bigint",
    }).notNull(),
  },
  (table) => [
    unique("purchase_adjustment_target_unique").on(
      table.projectId,
      table.id,
      table.sourceNamespaceId,
      table.resourceType,
      table.externalResourceId,
      table.currency,
    ),
    unique("purchase_project_id_unique").on(table.projectId, table.id),
    unique("purchase_participant_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("purchase_event_unique").on(table.projectId, table.eventId),
    unique("purchase_resource_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.resourceType,
      table.externalResourceId,
    ),
    foreignKey({
      columns: [
        table.projectId,
        table.eventId,
        table.participantId,
        table.sourceNamespaceId,
        table.eventType,
        table.paidAt,
      ],
      foreignColumns: [
        event.projectId,
        event.id,
        event.participantId,
        event.sourceNamespaceId,
        event.type,
        event.occurredAt,
      ],
      name: "purchase_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.subscriptionId, table.participantId],
      foreignColumns: [
        subscription.projectId,
        subscription.id,
        subscription.participantId,
      ],
      name: "purchase_subscription_fk",
    }).onDelete("restrict"),
    // purchase_event_fk pins the literal.
    check("purchase_event_type_check", sql`${table.eventType} = 'purchase'`),
    check(
      "purchase_currency_check",
      sql`${table.currency} ~ '^[A-Z]{3}$' AND ${table.currencyExponent} BETWEEN 0 AND 6`,
    ),
    check(
      "purchase_amount_check",
      sql`${table.paidAmountMinor} >= 0 AND ${table.taxMinor} >= 0 AND ${table.commissionableAmountMinor} >= 0 AND ${table.taxMinor} <= ${table.paidAmountMinor} AND ${table.commissionableAmountMinor} <= ${table.paidAmountMinor} - ${table.taxMinor}`,
    ),
    // A purchase anchor reads the participant's paid history.
    index("purchase_participant_paid_idx").on(
      table.projectId,
      table.participantId,
      table.paidAt,
    ),
  ],
);

export const intakeReceipt = pgTable(
  "intake_receipt",
  {
    ...identityFields("intakeReceipt"),
    participantId: text("participant_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    sourceDeliveryId: text("source_delivery_id").notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    payloadHash: text("payload_hash").notNull(),
    eventId: text("event_id"),
    subscriptionFactId: text("subscription_fact_id"),
  },
  (table) => [
    unique("intake_receipt_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.sourceDeliveryId,
    ),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "intake_receipt_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.eventId, table.participantId],
      foreignColumns: [event.projectId, event.id, event.participantId],
      name: "intake_receipt_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.subscriptionFactId, table.participantId],
      foreignColumns: [
        subscriptionFact.projectId,
        subscriptionFact.id,
        subscriptionFact.participantId,
      ],
      name: "intake_receipt_subscription_fact_fk",
    }).onDelete("restrict"),
    check(
      "intake_receipt_target_check",
      sql`num_nonnulls(${table.eventId}, ${table.subscriptionFactId}) = 1`,
    ),
  ],
);

// Canonical attribution records.
// A participant owns one code; each touch records its own enrollment.
export const referralCode = pgTable(
  "referral_code",
  {
    ...identityFields("referralCode"),
    code: text("code").notNull(),
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    // A code belongs to a Program of referrers:
    // program_kind is pinned to the Program by referral_code_program_fk, and
    // referral_code_program_kind_check refuses a loyalty Program.
    programKind: text("program_kind", { enum: programKinds })
      .notNull()
      .default("referral"),
  },
  (table) => [
    unique("referral_code_project_id_unique").on(table.projectId, table.id),
    unique("referral_code_code_unique").on(table.code),
    unique("referral_code_participant_program_unique").on(
      table.projectId,
      table.participantId,
      table.programId,
    ),
    unique("referral_code_owner_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("referral_code_program_unique").on(
      table.projectId,
      table.id,
      table.programId,
    ),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "referral_code_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.programId, table.programKind],
      foreignColumns: [program.projectId, program.id, program.kind],
      name: "referral_code_program_fk",
    }).onDelete("restrict"),
    check(
      "referral_code_program_kind_check",
      sql`${table.programKind} <> 'loyalty'`,
    ),
    check("referral_code_value_check", sql`length(btrim(${table.code})) > 0`),
  ],
);

export const referralLink = pgTable(
  "referral_link",
  {
    ...identityFields("referralLink"),
    slug: text("slug").notNull(),
    refCodeId: text("ref_code_id").notNull(),
    // Where an arrival through the link goes: a page on a host of the
    // Project (`allowedDestination`), or null for the Program landing page.
    // The redirect checks it again, because the Project URL can change.
    destinationUrl: text("destination_url"),
  },
  (table) => [
    unique("referral_link_project_id_unique").on(table.projectId, table.id),
    unique("referral_link_slug_unique").on(table.projectId, table.slug),
    // The target of touch_referral_link_fk: a click names the link and the
    // link's code. A link never changes its code.
    unique("referral_link_code_unique").on(
      table.projectId,
      table.id,
      table.refCodeId,
    ),
    foreignKey({
      columns: [table.projectId, table.refCodeId],
      foreignColumns: [referralCode.projectId, referralCode.id],
      name: "referral_link_ref_code_fk",
    }).onDelete("restrict"),
    check("referral_link_slug_check", sql`length(btrim(${table.slug})) > 0`),
    // A coarse guard; the service validates the hosts of the Project.
    check(
      "referral_link_destination_check",
      sql`${table.destinationUrl} ~ '^https?://[^/?#[:space:]]+'`,
    ),
  ],
);

// The referral clicks of one browser before RefRef knows who the person is.
// Only RefRef creates a handle, and the browser keeps its ID
// in a first-party cookie. An identification closes it. The guards migration keeps
// it append-only.
export const handle = pgTable(
  "handle",
  {
    ...identityFields("handle"),
    kind: text("kind", { enum: handleKinds }).notNull(),
    // The closed handle that the browser held when RefRef started this one:
    // a same-device signal for review.
    replacesHandleId: text("replaces_handle_id"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("handle_project_id_unique").on(table.projectId, table.id),
    foreignKey({
      columns: [table.projectId, table.replacesHandleId],
      foreignColumns: [table.projectId, table.id],
      name: "handle_replaces_fk",
    }).onDelete("restrict"),
    check(
      "handle_replaces_check",
      sql`${table.replacesHandleId} IS NULL OR ${table.replacesHandleId} <> ${table.id}`,
    ),
  ],
);

// One piece of referral evidence with its time. Each kind has
// the referrer side: the code, its owner, and the owner's enrollment in the
// code's Program. A `click` through a referral link is created without a
// handle at the redirect, and is attached to one open handle at the handoff
// exchange. A `code` names the fact on which the referee entered it. A
// `recorded` touch names who recorded the referral. The guards migration keeps a
// touch append-only except for that one attachment.
export const touch = pgTable(
  "touch",
  {
    ...identityFields("touch"),
    kind: text("kind", { enum: touchKinds }).notNull(),
    refCodeId: text("ref_code_id").notNull(),
    enrollmentId: text("enrollment_id").notNull(),
    // The code owner: the enrolled participant.
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    evidence: jsonb("evidence").$type<IntakeJsonObject>().notNull().default({}),
    // A click: its arrival key, the digest of its handoff, and its handle.
    sourceKey: text("source_key"),
    handoffDigest: text("handoff_digest"),
    handleId: text("handle_id"),
    attachedAt: timestamp("attached_at", { withTimezone: true }),
    // A code: the fact that carried it.
    eventId: text("event_id"),
    // A recorded referral: who recorded it.
    principal: text("principal").$type<PrincipalRef>(),
    // A click through a vanity link: the link, for its click count.
    referralLinkId: text("referral_link_id"),
  },
  (table) => [
    unique("touch_program_unique").on(
      table.projectId,
      table.id,
      table.programId,
    ),
    // The target of referral_touch_fk, which pins the touch kind of a
    // referral.
    unique("touch_referral_target_unique").on(
      table.projectId,
      table.id,
      table.kind,
      table.enrollmentId,
    ),
    // Finds the clicks of a handle.
    unique("touch_handle_touch_unique").on(
      table.projectId,
      table.handleId,
      table.id,
    ),
    unique("touch_source_unique").on(table.projectId, table.sourceKey),
    unique("touch_handoff_unique").on(table.projectId, table.handoffDigest),
    // A fact carries at most one referral code; it also finds
    // the code touch of a fact.
    uniqueIndex("touch_ref_code_event_unique")
      .on(table.projectId, table.eventId)
      .where(sql`${table.kind} = 'code'`),
    // The click counts of a code owner.
    index("touch_participant_click_idx")
      .on(table.projectId, table.participantId, table.programId)
      .where(sql`${table.kind} = 'click'`),
    foreignKey({
      columns: [table.projectId, table.refCodeId, table.participantId],
      foreignColumns: [
        referralCode.projectId,
        referralCode.id,
        referralCode.participantId,
      ],
      name: "touch_ref_code_fk",
    }).onDelete("restrict"),
    // The touch is in the code's Program.
    foreignKey({
      columns: [table.projectId, table.refCodeId, table.programId],
      foreignColumns: [
        referralCode.projectId,
        referralCode.id,
        referralCode.programId,
      ],
      name: "touch_ref_code_program_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.enrollmentId,
        table.participantId,
        table.programId,
      ],
      foreignColumns: [
        programEnrollment.projectId,
        programEnrollment.id,
        programEnrollment.participantId,
        programEnrollment.programId,
      ],
      name: "touch_enrollment_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.handleId],
      foreignColumns: [handle.projectId, handle.id],
      name: "touch_handle_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.eventId],
      foreignColumns: [event.projectId, event.id],
      name: "touch_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.referralLinkId, table.refCodeId],
      foreignColumns: [
        referralLink.projectId,
        referralLink.id,
        referralLink.refCodeId,
      ],
      name: "touch_referral_link_fk",
    }).onDelete("restrict"),
    // Counts the clicks of each link.
    index("touch_referral_link_idx")
      .on(table.projectId, table.referralLinkId)
      .where(sql`${table.referralLinkId} IS NOT NULL`),
    // Each kind sets exactly its own columns. A click has a handle exactly
    // when it is attached.
    check(
      "touch_kind_check",
      sql`(${table.kind} = 'click') = (${table.sourceKey} IS NOT NULL) AND (${table.kind} = 'click') = (${table.handoffDigest} IS NOT NULL) AND (${table.kind} = 'click' OR ${table.handleId} IS NULL) AND (${table.handleId} IS NULL) = (${table.attachedAt} IS NULL) AND (${table.kind} = 'code') = (${table.eventId} IS NOT NULL) AND (${table.kind} = 'recorded') = (${table.principal} IS NOT NULL) AND (${table.kind} = 'click' OR ${table.referralLinkId} IS NULL)`,
    ),
    check(
      "touch_source_check",
      sql`(${table.sourceKey} IS NULL OR length(btrim(${table.sourceKey})) > 0) AND (${table.handoffDigest} IS NULL OR length(btrim(${table.handoffDigest})) > 0)`,
    ),
    check(
      "touch_principal_check",
      sql`${table.principal} IS NULL OR ${principalRefCheck(table.principal)}`,
    ),
  ],
);

// A temporary key for a flow that starts before the account exists, such as a
// digest of a magic-link token. Handles are identified to it
// when the flow starts; it resolves once to the participant when the account
// is created. Rows are kept, so a key is never used again. The guards migration
// allows only that one resolution, before expiry.
export const reference = pgTable(
  "reference",
  {
    ...identityFields("reference"),
    key: text("key").notNull(),
    participantId: text("participant_id"),
    resolvedAt: timestamp("resolved_at", { withTimezone: true }),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    unique("reference_project_id_unique").on(table.projectId, table.id),
    unique("reference_key_unique").on(table.projectId, table.key),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "reference_participant_fk",
    }).onDelete("restrict"),
    check(
      "reference_resolution_check",
      sql`(${table.participantId} IS NULL) = (${table.resolvedAt} IS NULL)`,
    ),
    check(
      "reference_expiry_check",
      sql`${table.expiresAt} > ${table.createdAt}`,
    ),
    check(
      "reference_key_check",
      sql`length(btrim(${table.key})) > 0 AND char_length(${table.key}) <= 512`,
    ),
    // The references resolved to a participant: the handles identified to it.
    index("reference_participant_idx")
      .on(table.projectId, table.participantId)
      .where(sql`${table.participantId} IS NOT NULL`),
  ],
);

// "This handle belongs to participant P". It is sent once, at
// the identity moment, and it closes the handle: a later click in that
// browser starts a new handle. It names the participant, or a reference that
// resolves to one. The guards migration keeps it append-only.
export const identification = pgTable(
  "identification",
  {
    ...identityFields("identification"),
    handleId: text("handle_id").notNull(),
    participantId: text("participant_id"),
    referenceId: text("reference_id"),
    // The identity moment: the click window of the handle ends here.
    identifiedAt: timestamp("identified_at", { withTimezone: true }).notNull(),
    // The time of the insert, after the locks of the writer, not the start
    // of its transaction: an identification made after a fact of the
    // participant was recorded is received after it.
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .default(sql`statement_timestamp()`),
    principal: text("principal").$type<PrincipalRef>().notNull(),
  },
  (table) => [
    unique("identification_handle_unique").on(table.projectId, table.handleId),
    foreignKey({
      columns: [table.projectId, table.handleId],
      foreignColumns: [handle.projectId, handle.id],
      name: "identification_handle_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "identification_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.referenceId],
      foreignColumns: [reference.projectId, reference.id],
      name: "identification_reference_fk",
    }).onDelete("restrict"),
    check(
      "identification_target_check",
      sql`num_nonnulls(${table.participantId}, ${table.referenceId}) = 1`,
    ),
    check(
      "identification_time_check",
      sql`${table.identifiedAt} <= ${table.receivedAt}`,
    ),
    check("identification_principal_check", principalRefCheck(table.principal)),
    // The handles identified to a participant: its attribution candidates.
    index("identification_participant_idx")
      .on(table.projectId, table.participantId)
      .where(sql`${table.participantId} IS NOT NULL`),
    index("identification_reference_idx")
      .on(table.projectId, table.referenceId)
      .where(sql`${table.referenceId} IS NOT NULL`),
  ],
);

export const attributionPolicyVersion = pgTable(
  "attribution_policy_version",
  {
    ...identityFields("attributionPolicyVersion"),
    version: integer("version").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
    windowDays: integer("window_days").notNull().default(90),
    refereeMustBeNew: boolean("referee_must_be_new").notNull().default(false),
    selectionMode: text("selection_mode", { enum: selectionModes })
      .notNull()
      .default("last_touch"),
    preservationMode: text("preservation_mode", { enum: preservationModes })
      .notNull()
      .default("preserve_recorded_lead"),
    author: text("author").$type<PrincipalRef>().notNull(),
    changeNote: text("change_note").notNull(),
  },
  (table) => [
    unique("attribution_policy_project_id_unique").on(
      table.projectId,
      table.id,
    ),
    unique("attribution_policy_version_unique").on(
      table.projectId,
      table.version,
    ),
    unique("attribution_policy_effective_unique").on(
      table.projectId,
      table.effectiveAt,
    ),
    check("attribution_policy_version_check", sql`${table.version} >= 1`),
    check(
      "attribution_policy_effective_check",
      sql`${table.effectiveAt} >= ${table.publishedAt}`,
    ),
    check(
      "attribution_policy_launch_check",
      sql`${table.windowDays} = 90 AND ${table.selectionMode} = 'last_touch' AND ${table.preservationMode} = 'preserve_recorded_lead'`,
    ),
    check(
      "attribution_policy_author_check",
      sql`${principalRefCheck(table.author)} AND length(btrim(${table.changeNote})) > 0`,
    ),
  ],
);

// The preserved lead: one row for each referee in a Project.
// The referrer is the enrolled participant that owns the code of the touch;
// the referee is the participant of the binding Event or commencement. A
// touch makes one referral, and only a recorded referral has no binding fact.
export const referral = pgTable(
  "referral",
  {
    ...identityFields("referral"),
    programId: text("program_id").notNull(),
    enrollmentId: text("enrollment_id").notNull(),
    referrerParticipantId: text("referrer_participant_id").notNull(),
    refereeParticipantId: text("referee_participant_id").notNull(),
    touchId: text("touch_id").notNull(),
    // The kind of the touch, pinned by referral_touch_fk.
    touchKind: text("touch_kind", { enum: touchKinds }).notNull(),
    bindingEventId: text("binding_event_id"),
    bindingSubscriptionFactId: text("binding_subscription_fact_id"),
    bindingOccurredAt: timestamp("binding_occurred_at", {
      withTimezone: true,
    }).notNull(),
    selectedAt: timestamp("selected_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    policyVersionId: text("policy_version_id").notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("referral_project_id_unique").on(table.projectId, table.id),
    unique("referral_referee_unique").on(
      table.projectId,
      table.refereeParticipantId,
    ),
    unique("referral_referee_target_unique").on(
      table.projectId,
      table.id,
      table.refereeParticipantId,
    ),
    unique("referral_source_unique").on(
      table.projectId,
      table.id,
      table.refereeParticipantId,
      table.referrerParticipantId,
      table.enrollmentId,
      table.programId,
    ),
    unique("referral_touch_unique").on(table.projectId, table.touchId),
    foreignKey({
      columns: [table.projectId, table.refereeParticipantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "referral_referee_fk",
    }).onDelete("restrict"),
    // The referrer is the enrolled participant.
    foreignKey({
      columns: [
        table.projectId,
        table.enrollmentId,
        table.referrerParticipantId,
        table.programId,
      ],
      foreignColumns: [
        programEnrollment.projectId,
        programEnrollment.id,
        programEnrollment.participantId,
        programEnrollment.programId,
      ],
      name: "referral_enrollment_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.touchId,
        table.touchKind,
        table.enrollmentId,
      ],
      foreignColumns: [
        touch.projectId,
        touch.id,
        touch.kind,
        touch.enrollmentId,
      ],
      name: "referral_touch_fk",
    }).onDelete("restrict"),
    // The referee is the participant of the binding fact.
    foreignKey({
      columns: [
        table.projectId,
        table.bindingEventId,
        table.refereeParticipantId,
        table.bindingOccurredAt,
      ],
      foreignColumns: [
        event.projectId,
        event.id,
        event.participantId,
        event.occurredAt,
      ],
      name: "referral_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.bindingSubscriptionFactId,
        table.refereeParticipantId,
        table.bindingOccurredAt,
      ],
      foreignColumns: [
        subscriptionFact.projectId,
        subscriptionFact.id,
        subscriptionFact.participantId,
        subscriptionFact.occurredAt,
      ],
      name: "referral_fact_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.policyVersionId],
      foreignColumns: [
        attributionPolicyVersion.projectId,
        attributionPolicyVersion.id,
      ],
      name: "referral_policy_fk",
    }).onDelete("restrict"),
    // The foreign key pins the touch kind.
    check(
      "referral_binding_check",
      sql`num_nonnulls(${table.bindingEventId}, ${table.bindingSubscriptionFactId}) = 1 OR (${table.touchKind} = 'recorded' AND num_nonnulls(${table.bindingEventId}, ${table.bindingSubscriptionFactId}) = 0)`,
    ),
    // Self-referral is the only one RefRef knows.
    check(
      "referral_parties_check",
      sql`${table.referrerParticipantId} <> ${table.refereeParticipantId}`,
    ),
    // The newest referrals of a referrer on its Console page.
    // The referrals of a Program by binding time.
    index("referral_program_bound_idx").on(
      table.projectId,
      table.programId,
      table.bindingOccurredAt,
    ),
    index("referral_referrer_created_idx").on(
      table.projectId,
      table.referrerParticipantId,
      table.createdAt.desc().nullsFirst(),
      table.id,
    ),
  ],
);

// An operator void of one referral. Append-only and final: the referral stays,
// its later facts get no referral, and the void voids each of its Rewards.
export const referralVoid = pgTable(
  "referral_void",
  {
    ...identityFields("referralVoid"),
    referralId: text("referral_id").notNull(),
    reasonCode: text("reason_code", { enum: voidReasonCodes }).notNull(),
    reason: text("reason").notNull(),
    actor: text("actor").$type<PrincipalRef>().notNull(),
    operationKey: text("operation_key").notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("referral_void_project_id_unique").on(table.projectId, table.id),
    unique("referral_void_referral_unique").on(
      table.projectId,
      table.referralId,
    ),
    unique("referral_void_operation_unique").on(
      table.projectId,
      table.operationKey,
    ),
    foreignKey({
      columns: [table.projectId, table.referralId],
      foreignColumns: [referral.projectId, referral.id],
      name: "referral_void_referral_fk",
    }).onDelete("restrict"),
    check(
      "referral_void_reason_check",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check("referral_void_actor_check", principalRefCheck(table.actor)),
  ],
);

export const conversionAttribution = pgTable(
  "conversion_attribution",
  {
    ...identityFields("conversionAttribution"),
    eventId: text("event_id").notNull(),
    // The participant of the Event.
    participantId: text("participant_id").notNull(),
    outcome: text("outcome", { enum: attributionOutcomes }).notNull(),
    referralId: text("referral_id"),
    subscriptionId: text("subscription_id"),
    programId: text("program_id"),
    referrerParticipantId: text("referrer_participant_id"),
    enrollmentId: text("enrollment_id"),
    policyVersionId: text("policy_version_id"),
    method: text("method").notNull(),
    reason: text("reason", { enum: attributionReasons }).notNull(),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    inputs: jsonb("inputs").$type<IntakeJsonObject>().notNull(),
  },
  (table) => [
    unique("conversion_attribution_reward_unique").on(
      table.projectId,
      table.id,
      table.eventId,
      table.participantId,
      table.programId,
    ),
    unique("conversion_attribution_project_id_unique").on(
      table.projectId,
      table.id,
    ),
    unique("conversion_attribution_event_unique").on(
      table.projectId,
      table.eventId,
    ),
    unique("conversion_attribution_event_target_unique").on(
      table.projectId,
      table.id,
      table.eventId,
      table.participantId,
    ),
    foreignKey({
      columns: [table.projectId, table.eventId, table.participantId],
      foreignColumns: [event.projectId, event.id, event.participantId],
      name: "conversion_attribution_event_fk",
    }).onDelete("restrict"),
    // The participant of the Event is the referee of the Referral.
    foreignKey({
      columns: [
        table.projectId,
        table.referralId,
        table.participantId,
        table.referrerParticipantId,
        table.enrollmentId,
        table.programId,
      ],
      foreignColumns: [
        referral.projectId,
        referral.id,
        referral.refereeParticipantId,
        referral.referrerParticipantId,
        referral.enrollmentId,
        referral.programId,
      ],
      name: "conversion_attribution_referral_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.subscriptionId, table.participantId],
      foreignColumns: [
        subscription.projectId,
        subscription.id,
        subscription.participantId,
      ],
      name: "conversion_attribution_subscription_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.policyVersionId],
      foreignColumns: [
        attributionPolicyVersion.projectId,
        attributionPolicyVersion.id,
      ],
      name: "conversion_attribution_policy_fk",
    }).onDelete("restrict"),
    check(
      "conversion_attribution_outcome_check",
      sql`(${table.outcome} = 'attributed' AND num_nonnulls(${table.referralId}, ${table.programId}, ${table.referrerParticipantId}, ${table.enrollmentId}) = 4) OR (${table.outcome} = 'unattributed' AND num_nonnulls(${table.referralId}, ${table.programId}, ${table.referrerParticipantId}, ${table.enrollmentId}) = 0)`,
    ),
    // A fact before the first attribution policy, and a Subscription purchase
    // whose origin has no policy version, have no policy version.
    check(
      "conversion_attribution_policy_check",
      sql`${table.policyVersionId} IS NOT NULL OR ${table.outcome} = 'unattributed'`,
    ),
  ],
);

export const acquisition = pgTable(
  "acquisition",
  {
    ...identityFields("acquisition"),
    participantId: text("participant_id").notNull(),
    eventId: text("event_id").notNull(),
    conversionAttributionId: text("conversion_attribution_id"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table) => [
    unique("acquisition_participant_unique").on(
      table.projectId,
      table.participantId,
    ),
    foreignKey({
      columns: [
        table.projectId,
        table.conversionAttributionId,
        table.eventId,
        table.participantId,
      ],
      foreignColumns: [
        conversionAttribution.projectId,
        conversionAttribution.id,
        conversionAttribution.eventId,
        conversionAttribution.participantId,
      ],
      name: "acquisition_attribution_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.eventId, table.participantId],
      foreignColumns: [event.projectId, event.id, event.participantId],
      name: "acquisition_event_fk",
    }).onDelete("restrict"),
  ],
);

export const benefitRule = pgTable(
  "benefit_rule",
  {
    ...identityFields("benefitRule"),
    programId: text("program_id").notNull(),
    // The kind of the Program, pinned by benefit_rule_program_kind_fk, so
    // benefit_rule_role_kind_check can tie the role to it.
    programKind: text("program_kind", { enum: programKinds })
      .notNull()
      .default("referral"),
    // `signup`, `purchase`, or a tenant-defined `custom_` type; a rule of any
    // role can name any type.
    eventType: text("event_type").notNull(),
    beneficiaryRole: text("beneficiary_role", {
      enum: beneficiaryRoles,
    }).notNull(),
    // One primary rule per slot; bonus rules stack.
    purpose: text("purpose", { enum: rulePurposes }).notNull(),
    // The operator label. The guards migration lets only name and updated_at change.
    name: text("name").notNull(),
    initialEffectiveAt: timestamp("initial_effective_at", {
      withTimezone: true,
    }).notNull(),
  },
  (table) => [
    unique("benefit_rule_role_unique").on(
      table.projectId,
      table.id,
      table.programId,
      table.beneficiaryRole,
    ),
    unique("benefit_rule_project_id_unique").on(table.projectId, table.id),
    unique("benefit_rule_program_unique").on(
      table.projectId,
      table.id,
      table.programId,
    ),
    uniqueIndex("benefit_rule_primary_slot")
      .on(
        table.projectId,
        table.programId,
        table.eventType,
        table.beneficiaryRole,
      )
      .where(sql`${table.purpose} = 'primary'`),
    foreignKey({
      columns: [table.projectId, table.programId],
      foreignColumns: [program.projectId, program.id],
      name: "benefit_rule_program_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.programId, table.programKind],
      foreignColumns: [program.projectId, program.id, program.kind],
      name: "benefit_rule_program_kind_fk",
    }).onDelete("restrict"),
    check("benefit_rule_event_type_check", eventTypeCheck(table.eventType)),
    // A loyalty Program has subject rules; a referral Program the other roles.
    check(
      "benefit_rule_role_kind_check",
      sql`(${table.programKind} = 'loyalty') = (${table.beneficiaryRole} = 'subject')`,
    ),
    check("benefit_rule_name_check", sql`length(btrim(${table.name})) > 0`),
  ],
);

export const paidHistoryEvidence = pgTable(
  "paid_history_evidence",
  {
    ...identityFields("paidHistoryEvidence"),
    // A proof belongs to a participant, not to a rule.
    participantId: text("participant_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    sourceEvidenceId: text("source_evidence_id").notNull(),
    coveredFrom: timestamp("covered_from", { withTimezone: true }).notNull(),
    coveredThrough: timestamp("covered_through", {
      withTimezone: true,
    }).notNull(),
    purchaseKeys: jsonb("purchase_keys")
      .$type<PaidHistoryEvidenceIntake["coverage"]["purchaseKeys"]>()
      .notNull(),
    complete: boolean("complete").notNull(),
    verifiedAt: timestamp("verified_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    sourceSnapshot: jsonb("source_snapshot")
      .$type<IntakeJsonObject>()
      .notNull(),
    supersedesEvidenceId: text("supersedes_evidence_id"),
    factsHash: text("facts_hash").notNull(),
  },
  (table) => [
    unique("paid_history_evidence_project_id_unique").on(
      table.projectId,
      table.id,
    ),
    // Only a composite foreign-key target; a participant can have many proofs.
    unique("paid_history_evidence_participant_unique").on(
      table.projectId,
      table.id,
      table.participantId,
    ),
    unique("paid_history_evidence_source_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.sourceEvidenceId,
    ),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "paid_history_evidence_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "paid_history_evidence_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.supersedesEvidenceId,
        table.participantId,
      ],
      foreignColumns: [table.projectId, table.id, table.participantId],
      name: "paid_history_evidence_supersedes_fk",
    }).onDelete("restrict"),
    check(
      "paid_history_evidence_coverage_check",
      sql`${table.coveredFrom} <= ${table.coveredThrough}`,
    ),
    check(
      "paid_history_evidence_supersedes_check",
      sql`${table.supersedesEvidenceId} IS NULL OR ${table.supersedesEvidenceId} <> ${table.id}`,
    ),
    // A purchase anchor reads the participant's proofs.
    index("paid_history_evidence_participant_idx").on(
      table.projectId,
      table.participantId,
    ),
  ],
);

/**
 * A unit of the operator's product that a custom reward grants, for example
 * `storage_mb` = "MB of storage". Each Project keeps one
 * list that all its Programs share. The key is fixed once terms use the unit
 * (protect_custom_unit); the names are labels and can change.
 */
export const customUnit = pgTable(
  "custom_unit",
  {
    ...identityFields("customUnit"),
    key: text("key").notNull(),
    name: text("name").notNull(),
    namePlural: text("name_plural").notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    unique("custom_unit_project_id_unique").on(table.projectId, table.id),
    unique("custom_unit_key_unique").on(table.projectId, table.key),
    check(
      "custom_unit_key_check",
      sql`${table.key} ~ ${sql.raw(`'${customUnitKeyPattern.source}'`)}`,
    ),
    check(
      "custom_unit_name_check",
      sql`length(btrim(${table.name})) > 0 AND char_length(${table.name}) <= 64 AND length(btrim(${table.namePlural})) > 0 AND char_length(${table.namePlural}) <= 64`,
    ),
  ],
);

export const rewardTermsVersion = pgTable(
  "reward_terms_version",
  {
    ...identityFields("rewardTermsVersion"),
    ruleId: text("rule_id").notNull(),
    programId: text("program_id").notNull(),
    beneficiaryRole: text("beneficiary_role", {
      enum: beneficiaryRoles,
    }).notNull(),
    benefitKind: text("benefit_kind", { enum: benefitKinds }).notNull(),
    version: integer("version").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    effectiveAt: timestamp("effective_at", { withTimezone: true }).notNull(),
    enabled: boolean("enabled").notNull(),
    calculation: text("calculation", { enum: calculations }).notNull(),
    fixedAmountMinor: bigint("fixed_amount_minor", { mode: "bigint" }),
    currency: text("currency"),
    currencyExponent: integer("currency_exponent"),
    rateBps: integer("rate_bps"),
    durationMode: text("duration_mode", { enum: durationModes }).notNull(),
    durationMonths: integer("duration_months"),
    // A custom reward: a quantity of one of the Project's custom units, and
    // an optional validity that the product applies.
    customUnitId: text("custom_unit_id"),
    quantity: integer("quantity"),
    validityDays: integer("validity_days"),
    // The most Rewards that one beneficiary earns from the rule, across its
    // versions; null for no cap.
    maxRewardsPerBeneficiary: integer("max_rewards_per_beneficiary"),
    roundingPolicy: text("rounding_policy", { enum: roundingPolicies })
      .notNull()
      .default("half_up"),
    refundPolicy: text("refund_policy", { enum: refundPolicies })
      .notNull()
      .default("proportional"),
    author: text("author").$type<PrincipalRef>().notNull(),
    changeNote: text("change_note").notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("reward_terms_project_id_unique").on(table.projectId, table.id),
    unique("reward_terms_version_unique").on(
      table.projectId,
      table.ruleId,
      table.version,
    ),
    unique("reward_terms_effective_unique").on(
      table.projectId,
      table.ruleId,
      table.effectiveAt,
    ),
    unique("reward_terms_rule_unique").on(
      table.projectId,
      table.id,
      table.ruleId,
      table.programId,
      table.beneficiaryRole,
    ),
    unique("reward_terms_benefit_unique").on(
      table.projectId,
      table.id,
      table.ruleId,
      table.programId,
      table.beneficiaryRole,
      table.benefitKind,
    ),
    foreignKey({
      columns: [
        table.projectId,
        table.ruleId,
        table.programId,
        table.beneficiaryRole,
      ],
      foreignColumns: [
        benefitRule.projectId,
        benefitRule.id,
        benefitRule.programId,
        benefitRule.beneficiaryRole,
      ],
      name: "reward_terms_rule_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.customUnitId],
      foreignColumns: [customUnit.projectId, customUnit.id],
      name: "reward_terms_custom_unit_fk",
    }).onDelete("restrict"),
    // Terms take effect at publication.
    check(
      "reward_terms_publication_check",
      sql`${table.version} >= 1 AND ${table.effectiveAt} = ${table.publishedAt}`,
    ),
    // The referee takes credit or a discount.
    check(
      "reward_terms_cash_referrer_check",
      sql`${table.benefitKind} <> 'cash' OR ${table.beneficiaryRole} IN ('referrer', 'subject')`,
    ),
    check(
      "reward_terms_calculation_check",
      sql`(${table.calculation} = 'fixed' AND ${table.fixedAmountMinor} >= 0 AND ${table.fixedAmountMinor} IS NOT NULL AND ${table.currency} IS NOT NULL AND ${table.currency} ~ '^[A-Z]{3}$' AND ${table.currencyExponent} IS NOT NULL AND ${table.currencyExponent} BETWEEN 0 AND 6 AND ${table.rateBps} IS NULL AND ${table.benefitKind} IN ('cash', 'credit')) OR (${table.calculation} IN ('percentage', 'percentage_discount') AND ${table.fixedAmountMinor} IS NULL AND ${table.currency} IS NULL AND ${table.currencyExponent} IS NULL AND ${table.rateBps} IS NOT NULL AND ${table.rateBps} BETWEEN 0 AND 10000 AND ((${table.calculation} = 'percentage' AND ${table.benefitKind} IN ('cash', 'credit')) OR (${table.calculation} = 'percentage_discount' AND ${table.benefitKind} = 'discount'))) OR (${table.calculation} = 'fixed_quantity' AND ${table.benefitKind} = 'custom' AND ${table.fixedAmountMinor} IS NULL AND ${table.currency} IS NULL AND ${table.currencyExponent} IS NULL AND ${table.rateBps} IS NULL)`,
    ),
    // A custom reward has a unit and a quantity; no other kind has either.
    check(
      "reward_terms_custom_check",
      sql`(${table.benefitKind} = 'custom') = (${table.customUnitId} IS NOT NULL) AND (${table.benefitKind} = 'custom') = (${table.quantity} IS NOT NULL) AND (${table.quantity} IS NULL OR ${table.quantity} BETWEEN 1 AND 1000000000) AND (${table.validityDays} IS NULL OR (${table.benefitKind} = 'custom' AND ${table.validityDays} BETWEEN 1 AND 3650))`,
    ),
    check(
      "reward_terms_cap_check",
      sql`${table.maxRewardsPerBeneficiary} IS NULL OR ${table.maxRewardsPerBeneficiary} BETWEEN 1 AND 1000000`,
    ),
    check(
      "reward_terms_duration_check",
      sql`(${table.durationMode} = 'fixed' AND ${table.durationMonths} IS NOT NULL AND ${table.durationMonths} > 0) OR (${table.durationMode} IN ('once', 'lifetime') AND ${table.durationMonths} IS NULL)`,
    ),
    check(
      "reward_terms_policy_check",
      sql`${table.roundingPolicy} = 'half_up' AND ${table.refundPolicy} = 'proportional' AND ${principalRefCheck(table.author)} AND length(btrim(${table.changeNote})) > 0`,
    ),
  ],
);

export const benefitAllowance = pgTable(
  "benefit_allowance",
  {
    ...identityFields("benefitAllowance"),
    // One allowance for each participant, rule, role, and period. For a
    // referrer or referee rule the participant is the referee
    // of a Referral (protect_benefit_allowance); for a subject rule it is
    // the participant of the Events.
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    ruleId: text("rule_id").notNull(),
    beneficiaryRole: text("beneficiary_role", {
      enum: beneficiaryRoles,
    }).notNull(),
    // The calendar period of the allowance; '' for once and lifetime. A
    // per-period policy later keys its allowances here.
    periodKey: text("period_key").notNull().default(""),
    anchorState: text("anchor_state", { enum: anchorStates })
      .notNull()
      .default("unresolved"),
    anchorEventId: text("anchor_event_id"),
    anchorAt: timestamp("anchor_at", { withTimezone: true }),
    anchorBasis: text("anchor_basis", { enum: anchorBases }),
    anchorHistoryEvidenceId: text("anchor_history_evidence_id"),
    anchorEvidence: jsonb("anchor_evidence").$type<IntakeJsonObject>(),
    onceClaimEventId: text("once_claim_event_id"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("benefit_allowance_project_id_unique").on(table.projectId, table.id),
    unique("benefit_allowance_rule_role_unique").on(
      table.projectId,
      table.participantId,
      table.ruleId,
      table.beneficiaryRole,
      table.periodKey,
    ),
    unique("benefit_allowance_evaluation_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.programId,
      table.ruleId,
      table.beneficiaryRole,
    ),
    foreignKey({
      columns: [table.projectId, table.participantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "benefit_allowance_participant_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.ruleId,
        table.programId,
        table.beneficiaryRole,
      ],
      foreignColumns: [
        benefitRule.projectId,
        benefitRule.id,
        benefitRule.programId,
        benefitRule.beneficiaryRole,
      ],
      name: "benefit_allowance_rule_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.anchorEventId,
        table.participantId,
        table.anchorAt,
      ],
      foreignColumns: [
        event.projectId,
        event.id,
        event.participantId,
        event.occurredAt,
      ],
      name: "benefit_allowance_anchor_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.onceClaimEventId, table.participantId],
      foreignColumns: [event.projectId, event.id, event.participantId],
      name: "benefit_allowance_claim_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.anchorHistoryEvidenceId,
        table.participantId,
      ],
      foreignColumns: [
        paidHistoryEvidence.projectId,
        paidHistoryEvidence.id,
        paidHistoryEvidence.participantId,
      ],
      name: "benefit_allowance_history_fk",
    }).onDelete("restrict"),
    check(
      "benefit_allowance_anchor_check",
      sql`(${table.anchorState} = 'unresolved' AND num_nonnulls(${table.anchorEventId}, ${table.anchorAt}, ${table.anchorBasis}, ${table.anchorHistoryEvidenceId}, ${table.anchorEvidence}, ${table.onceClaimEventId}) = 0) OR (${table.anchorState} = 'finalized' AND ${table.anchorEventId} IS NOT NULL AND ${table.anchorAt} IS NOT NULL AND ${table.anchorBasis} IS NOT NULL AND ${table.anchorEvidence} IS NOT NULL AND ((${table.anchorBasis} = 'event' AND ${table.anchorHistoryEvidenceId} IS NULL) OR (${table.anchorBasis} = 'purchase' AND ${table.anchorHistoryEvidenceId} IS NOT NULL)))`,
    ),
    check(
      "benefit_allowance_claim_check",
      sql`${table.onceClaimEventId} IS NULL OR ${table.onceClaimEventId} = ${table.anchorEventId}`,
    ),
  ],
);

export const rewardEvaluation = pgTable(
  "reward_evaluation",
  {
    ...identityFields("rewardEvaluation"),
    eventId: text("event_id").notNull(),
    // Null for a subject evaluation, which does not wait for attribution.
    conversionAttributionId: text("conversion_attribution_id"),
    // The participant of the Event.
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    ruleId: text("rule_id").notNull(),
    termsVersionId: text("terms_version_id").notNull(),
    beneficiaryRole: text("beneficiary_role", {
      enum: beneficiaryRoles,
    }).notNull(),
    allowanceId: text("allowance_id"),
    outcome: text("outcome", { enum: evaluationOutcomes }).notNull(),
    reason: text("reason").notNull(),
    calculationSnapshot: jsonb("calculation_snapshot")
      .$type<IntakeJsonObject>()
      .notNull(),
    evaluatedAt: timestamp("evaluated_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("reward_evaluation_project_id_unique").on(table.projectId, table.id),
    unique("reward_evaluation_event_rule_unique").on(
      table.projectId,
      table.eventId,
      table.ruleId,
      table.beneficiaryRole,
    ),
    unique("reward_evaluation_reward_unique").on(
      table.projectId,
      table.id,
      table.participantId,
      table.programId,
      table.ruleId,
      table.termsVersionId,
      table.beneficiaryRole,
    ),
    unique("reward_evaluation_allowance_unique").on(
      table.projectId,
      table.id,
      table.allowanceId,
    ),
    // The participant of the evaluation is the participant of its Event,
    // also without a decision.
    foreignKey({
      columns: [table.projectId, table.eventId, table.participantId],
      foreignColumns: [event.projectId, event.id, event.participantId],
      name: "reward_evaluation_event_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.conversionAttributionId,
        table.eventId,
        table.participantId,
        table.programId,
      ],
      foreignColumns: [
        conversionAttribution.projectId,
        conversionAttribution.id,
        conversionAttribution.eventId,
        conversionAttribution.participantId,
        conversionAttribution.programId,
      ],
      name: "reward_evaluation_decision_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.termsVersionId,
        table.ruleId,
        table.programId,
        table.beneficiaryRole,
      ],
      foreignColumns: [
        rewardTermsVersion.projectId,
        rewardTermsVersion.id,
        rewardTermsVersion.ruleId,
        rewardTermsVersion.programId,
        rewardTermsVersion.beneficiaryRole,
      ],
      name: "reward_evaluation_terms_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.allowanceId,
        table.participantId,
        table.programId,
        table.ruleId,
        table.beneficiaryRole,
      ],
      foreignColumns: [
        benefitAllowance.projectId,
        benefitAllowance.id,
        benefitAllowance.participantId,
        benefitAllowance.programId,
        benefitAllowance.ruleId,
        benefitAllowance.beneficiaryRole,
      ],
      name: "reward_evaluation_allowance_fk",
    }).onDelete("restrict"),
    check(
      "reward_evaluation_subject_check",
      sql`(${table.beneficiaryRole} = 'subject') = (${table.conversionAttributionId} IS NULL)`,
    ),
  ],
);

export const earnedReward = pgTable(
  "earned_reward",
  {
    ...identityFields("earnedReward"),
    evaluationId: text("evaluation_id").notNull(),
    // The participant of the Event: the referee of the Referral.
    participantId: text("participant_id").notNull(),
    programId: text("program_id").notNull(),
    ruleId: text("rule_id").notNull(),
    termsVersionId: text("terms_version_id").notNull(),
    allowanceId: text("allowance_id"),
    beneficiaryRole: text("beneficiary_role", {
      enum: beneficiaryRoles,
    }).notNull(),
    beneficiaryParticipantId: text("beneficiary_participant_id").notNull(),
    benefitKind: text("benefit_kind", { enum: benefitKinds }).notNull(),
    amountMinor: bigint("amount_minor", { mode: "bigint" }),
    currency: text("currency"),
    currencyExponent: integer("currency_exponent"),
    typedBenefitSnapshot: jsonb(
      "typed_benefit_snapshot",
    ).$type<IntakeJsonObject>(),
    purchaseId: text("purchase_id"),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("earned_reward_project_id_unique").on(table.projectId, table.id),
    unique("earned_reward_evaluation_unique").on(
      table.projectId,
      table.evaluationId,
    ),
    // The target of reward_fulfillment_reward_fk, which pins the kind.
    unique("earned_reward_kind_unique").on(
      table.projectId,
      table.id,
      table.benefitKind,
    ),
    unique("earned_reward_adjustment_unique").on(
      table.projectId,
      table.id,
      table.purchaseId,
      table.currency,
    ),
    foreignKey({
      columns: [
        table.projectId,
        table.evaluationId,
        table.participantId,
        table.programId,
        table.ruleId,
        table.termsVersionId,
        table.beneficiaryRole,
      ],
      foreignColumns: [
        rewardEvaluation.projectId,
        rewardEvaluation.id,
        rewardEvaluation.participantId,
        rewardEvaluation.programId,
        rewardEvaluation.ruleId,
        rewardEvaluation.termsVersionId,
        rewardEvaluation.beneficiaryRole,
      ],
      name: "earned_reward_evaluation_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.evaluationId, table.allowanceId],
      foreignColumns: [
        rewardEvaluation.projectId,
        rewardEvaluation.id,
        rewardEvaluation.allowanceId,
      ],
      name: "earned_reward_evaluation_allowance_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.termsVersionId,
        table.ruleId,
        table.programId,
        table.beneficiaryRole,
        table.benefitKind,
      ],
      foreignColumns: [
        rewardTermsVersion.projectId,
        rewardTermsVersion.id,
        rewardTermsVersion.ruleId,
        rewardTermsVersion.programId,
        rewardTermsVersion.beneficiaryRole,
        rewardTermsVersion.benefitKind,
      ],
      name: "earned_reward_terms_fk",
    }).onDelete("restrict"),
    // The guards migration checks that a referrer Reward goes to the referrer of
    // the attributed decision.
    foreignKey({
      columns: [table.projectId, table.beneficiaryParticipantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "earned_reward_beneficiary_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.purchaseId, table.participantId],
      foreignColumns: [purchase.projectId, purchase.id, purchase.participantId],
      name: "earned_reward_purchase_fk",
    }).onDelete("restrict"),
    // A referee or subject Reward goes to the participant of the Event. The
    // role comes from the rule through earned_reward_terms_fk and
    // reward_terms_rule_fk.
    check(
      "earned_reward_beneficiary_check",
      sql`${table.beneficiaryRole} = 'referrer' OR ${table.beneficiaryParticipantId} = ${table.participantId}`,
    ),
    check(
      "earned_reward_benefit_check",
      sql`(${table.benefitKind} IN ('cash', 'credit') AND ${table.amountMinor} IS NOT NULL AND ${table.amountMinor} > 0 AND ${table.currency} IS NOT NULL AND ${table.currency} ~ '^[A-Z]{3}$' AND ${table.currencyExponent} IS NOT NULL AND ${table.currencyExponent} BETWEEN 0 AND 6 AND ${table.typedBenefitSnapshot} IS NULL) OR (${table.benefitKind} IN ('discount', 'custom') AND ${table.amountMinor} IS NULL AND ${table.currency} IS NULL AND ${table.currencyExponent} IS NULL AND ${table.typedBenefitSnapshot} IS NOT NULL AND jsonb_typeof(${table.typedBenefitSnapshot}) = 'object')`,
    ),
    // Purchase adjustments read the Rewards of their Purchase.
    index("earned_reward_purchase_idx").on(table.projectId, table.purchaseId),
    // GET /v1/rewards pages a Project's Rewards by (created_at, id), newest
    // first; Program analytics read a Program's Rewards of one kind.
    index("earned_reward_created_idx").on(
      table.projectId,
      table.createdAt,
      table.id,
    ),
    index("earned_reward_program_idx").on(
      table.projectId,
      table.programId,
      table.benefitKind,
    ),
    // The Rewards of a beneficiary: the Rewards tab of the Widget, newest
    // first.
    index("earned_reward_beneficiary_created_idx").on(
      table.projectId,
      table.beneficiaryParticipantId,
      table.programId,
      table.createdAt.desc().nullsFirst(),
      table.id.desc(),
    ),
  ],
);

export const purchaseAdjustment = pgTable(
  "purchase_adjustment",
  {
    ...identityFields("purchaseAdjustment"),
    sourceNamespaceId: text("source_namespace_id").notNull(),
    externalOperationId: text("external_operation_id").notNull(),
    resourceType: text("resource_type", { enum: resourceTypes }).notNull(),
    externalResourceId: text("external_resource_id").notNull(),
    purchaseId: text("purchase_id"),
    applicationSequence: integer("application_sequence"),
    kind: text("kind", { enum: adjustmentKinds }).notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
    receivedAt: timestamp("received_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    currency: text("currency").notNull(),
    eligibleBaseDeltaMinor: bigint("eligible_base_delta_minor", {
      mode: "bigint",
    }).notNull(),
    reversesAdjustmentId: text("reverses_adjustment_id"),
    actor: text("actor").$type<PrincipalRef>().notNull(),

    reason: text("reason").notNull(),
    evidence: jsonb("evidence").$type<IntakeJsonObject>().notNull(),
    factsHash: text("facts_hash").notNull(),
    ...processingFields(purchaseAdjustmentProcessingReasons),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("purchase_adjustment_project_id_unique").on(
      table.projectId,
      table.id,
    ),
    unique("purchase_adjustment_sequence_unique").on(
      table.projectId,
      table.purchaseId,
      table.applicationSequence,
    ),
    unique("purchase_adjustment_operation_unique").on(
      table.projectId,
      table.sourceNamespaceId,
      table.externalOperationId,
    ),
    unique("purchase_adjustment_economic_unique").on(
      table.projectId,
      table.id,
      table.sourceNamespaceId,
      table.resourceType,
      table.externalResourceId,
      table.currency,
    ),
    unique("purchase_adjustment_reward_unique").on(
      table.projectId,
      table.id,
      table.purchaseId,
      table.currency,
    ),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "purchase_adjustment_namespace_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.purchaseId,
        table.sourceNamespaceId,
        table.resourceType,
        table.externalResourceId,
        table.currency,
      ],
      foreignColumns: [
        purchase.projectId,
        purchase.id,
        purchase.sourceNamespaceId,
        purchase.resourceType,
        purchase.externalResourceId,
        purchase.currency,
      ],
      name: "purchase_adjustment_purchase_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.reversesAdjustmentId,
        table.sourceNamespaceId,
        table.resourceType,
        table.externalResourceId,
        table.currency,
      ],
      foreignColumns: [
        table.projectId,
        table.id,
        table.sourceNamespaceId,
        table.resourceType,
        table.externalResourceId,
        table.currency,
      ],
      name: "purchase_adjustment_reversal_fk",
    }).onDelete("restrict"),
    check(
      "purchase_adjustment_kind_check",
      sql`(${table.kind} IN ('refund', 'dispute_loss', 'cancellation') AND ${table.eligibleBaseDeltaMinor} <= 0 AND ${table.reversesAdjustmentId} IS NULL) OR (${table.kind} = 'restoration' AND ${table.eligibleBaseDeltaMinor} > 0 AND ${table.reversesAdjustmentId} IS NOT NULL AND ${table.reversesAdjustmentId} <> ${table.id})`,
    ),
    check(
      "purchase_adjustment_currency_check",
      sql`${table.currency} ~ '^[A-Z]{3}$'`,
    ),
    check(
      "purchase_adjustment_processing_check",
      sql`${table.attemptCount} >= 0 AND ((${table.processingState} = 'pending' AND ${table.applicationSequence} IS NULL) OR (${table.processingState} = 'complete' AND ${table.purchaseId} IS NOT NULL AND ${table.applicationSequence} IS NOT NULL AND ${table.applicationSequence} > 0))`,
    ),
    check(
      "purchase_adjustment_processing_reason_check",
      processingReasonCheck(table, purchaseAdjustmentProcessingReasons),
    ),
    check("purchase_adjustment_actor_check", principalRefCheck(table.actor)),
    index("purchase_adjustment_pending_idx")
      .on(table.nextAttemptAt, table.id)
      .where(sql`${table.processingState} = 'pending'`),
    // Adjustment application reads the operations of one resource.
    index("purchase_adjustment_target_idx").on(
      table.projectId,
      table.sourceNamespaceId,
      table.resourceType,
      table.externalResourceId,
    ),
  ],
);

export const rewardAdjustment = pgTable(
  "reward_adjustment",
  {
    ...identityFields("rewardAdjustment"),
    purchaseAdjustmentId: text("purchase_adjustment_id").notNull(),
    rewardId: text("reward_id").notNull(),
    purchaseId: text("purchase_id").notNull(),
    currency: text("currency").notNull(),
    signedAmountMinor: bigint("signed_amount_minor", {
      mode: "bigint",
    }).notNull(),
    calculationSnapshot: jsonb("calculation_snapshot")
      .$type<IntakeJsonObject>()
      .notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("reward_adjustment_project_id_unique").on(table.projectId, table.id),
    unique("reward_adjustment_operation_reward_unique").on(
      table.projectId,
      table.purchaseAdjustmentId,
      table.rewardId,
    ),
    foreignKey({
      columns: [
        table.projectId,
        table.purchaseAdjustmentId,
        table.purchaseId,
        table.currency,
      ],
      foreignColumns: [
        purchaseAdjustment.projectId,
        purchaseAdjustment.id,
        purchaseAdjustment.purchaseId,
        purchaseAdjustment.currency,
      ],
      name: "reward_adjustment_operation_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [
        table.projectId,
        table.rewardId,
        table.purchaseId,
        table.currency,
      ],
      foreignColumns: [
        earnedReward.projectId,
        earnedReward.id,
        earnedReward.purchaseId,
        earnedReward.currency,
      ],
      name: "reward_adjustment_reward_fk",
    }).onDelete("restrict"),
    // Adjustment application reads the recorded Reward adjustments of a
    // Purchase.
    index("reward_adjustment_purchase_idx").on(
      table.projectId,
      table.purchaseId,
    ),
    // The net amount of a Reward sums its adjustments.
    index("reward_adjustment_reward_idx").on(table.projectId, table.rewardId),
  ],
);

// An operator void of one earned Reward. Append-only and final;
// the guards migration blocks a later reward_adjustment for a voided Reward.
export const rewardVoid = pgTable(
  "reward_void",
  {
    ...identityFields("rewardVoid"),
    rewardId: text("reward_id").notNull(),
    reasonCode: text("reason_code", { enum: voidReasonCodes }).notNull(),
    reason: text("reason").notNull(),
    actor: text("actor").$type<PrincipalRef>().notNull(),
    // The referral void that voided the Reward with its referral, if any.
    referralVoidId: text("referral_void_id"),
    operationKey: text("operation_key").notNull(),
  },
  (table): PgTableExtraConfigValue[] => [
    unique("reward_void_project_id_unique").on(table.projectId, table.id),
    unique("reward_void_reward_unique").on(table.projectId, table.rewardId),
    unique("reward_void_operation_unique").on(
      table.projectId,
      table.operationKey,
    ),
    foreignKey({
      columns: [table.projectId, table.rewardId],
      foreignColumns: [earnedReward.projectId, earnedReward.id],
      name: "reward_void_reward_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.referralVoidId],
      foreignColumns: [referralVoid.projectId, referralVoid.id],
      name: "reward_void_referral_void_fk",
    }).onDelete("restrict"),
    check("reward_void_reason_check", sql`length(btrim(${table.reason})) > 0`),
    check("reward_void_actor_check", principalRefCheck(table.actor)),
  ],
);

/**
 * How many Rewards one beneficiary holds from one rule: earning
 * increments it and a void decrements it, in the transaction of the fact. The
 * row lock serializes concurrent earning against `maxRewardsPerBeneficiary`.
 */
export const benefitCapUsage = pgTable(
  "benefit_cap_usage",
  {
    ...identityFields("benefitCapUsage"),
    ruleId: text("rule_id").notNull(),
    beneficiaryParticipantId: text("beneficiary_participant_id").notNull(),
    rewardCount: integer("reward_count").notNull().default(0),
  },
  (table) => [
    unique("benefit_cap_usage_project_id_unique").on(table.projectId, table.id),
    unique("benefit_cap_usage_beneficiary_unique").on(
      table.projectId,
      table.ruleId,
      table.beneficiaryParticipantId,
    ),
    foreignKey({
      columns: [table.projectId, table.ruleId],
      foreignColumns: [benefitRule.projectId, benefitRule.id],
      name: "benefit_cap_usage_rule_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.beneficiaryParticipantId],
      foreignColumns: [participant.projectId, participant.id],
      name: "benefit_cap_usage_participant_fk",
    }).onDelete("restrict"),
    check("benefit_cap_usage_count_check", sql`${table.rewardCount} >= 0`),
  ],
);

/**
 * The methods of each benefit kind as a CHECK: the router of
 * `@refref/referral` picks one of them.
 */
const methodByKindCheck = (kind: SQLWrapper, method: SQLWrapper) =>
  sql.join(
    Object.entries(fulfillmentMethodsByKind).map(
      ([benefitKind, methods]) =>
        sql`(${kind} = ${sql.raw(`'${benefitKind}'`)} AND ${method} IN (${sqlList(methods)}))`,
    ),
    sql` OR `,
  );
const referenceCheck = (column: SQLWrapper) =>
  sql`${column} IS NULL OR (length(btrim(${column})) > 0 AND char_length(${column}) <= 512)`;

/**
 * The one fulfillment record of a Reward, created when the Reward is earned.
 * `method` says who delivers it; `status` is where the delivery is. Each
 * change of status appends a `rewardFulfillmentChange`, so the history stays
 * append-only. The fulfillment columns hold the grant and the revocation
 * columns the removal of a voided grant; a cash Reward is never revoked. The
 * guards migration freezes the Reward, its kind, and the row.
 */
export const rewardFulfillment = pgTable(
  "reward_fulfillment",
  {
    ...identityFields("rewardFulfillment"),
    rewardId: text("reward_id").notNull(),
    benefitKind: text("benefit_kind", { enum: benefitKinds }).notNull(),
    method: text("method", { enum: fulfillmentMethods }).notNull(),
    status: text("status", { enum: fulfillmentStatuses }).notNull(),
    // Why a pending or failed record waits; the Console shows it.
    reason: text("reason", { enum: fulfillmentReasons }),
    // The operator's reference of a grant.
    externalReference: text("external_reference"),
    fulfilledAt: timestamp("fulfilled_at", { withTimezone: true }),
    fulfilledBy: text("fulfilled_by").$type<PrincipalRef>(),
    revocationReference: text("revocation_reference"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    revokedBy: text("revoked_by").$type<PrincipalRef>(),
  },
  (table) => [
    unique("reward_fulfillment_project_id_unique").on(
      table.projectId,
      table.id,
    ),
    unique("reward_fulfillment_reward_unique").on(
      table.projectId,
      table.rewardId,
    ),
    // The target of reward_fulfillment_change_fulfillment_fk.
    unique("reward_fulfillment_change_target_unique").on(
      table.projectId,
      table.id,
      table.rewardId,
    ),
    foreignKey({
      columns: [table.projectId, table.rewardId, table.benefitKind],
      foreignColumns: [
        earnedReward.projectId,
        earnedReward.id,
        earnedReward.benefitKind,
      ],
      name: "reward_fulfillment_reward_fk",
    }).onDelete("restrict"),
    check(
      "reward_fulfillment_method_check",
      methodByKindCheck(table.benefitKind, table.method),
    ),
    // A grant has its time and actor; a revocation needs a grant before it.
    check(
      "reward_fulfillment_grant_check",
      sql`(${table.status} IN ('fulfilled', 'revocation_pending', 'revoked')) = (${table.fulfilledAt} IS NOT NULL) AND (${table.fulfilledAt} IS NULL) = (${table.fulfilledBy} IS NULL)`,
    ),
    check(
      "reward_fulfillment_revocation_check",
      sql`(${table.status} = 'revoked') = (${table.revokedAt} IS NOT NULL) AND (${table.revokedAt} IS NULL) = (${table.revokedBy} IS NULL) AND (${table.revokedAt} IS NOT NULL OR ${table.revocationReference} IS NULL)`,
    ),
    // A cash Reward cannot be revoked.
    check(
      "reward_fulfillment_cash_check",
      sql`${table.benefitKind} <> 'cash' OR ${table.status} NOT IN ('revocation_pending', 'revoked')`,
    ),
    check(
      "reward_fulfillment_reason_check",
      sql`${table.reason} IS NULL OR ${table.status} IN ('pending', 'revocation_pending')`,
    ),
    check(
      "reward_fulfillment_reference_check",
      sql`(${referenceCheck(table.externalReference)}) AND (${referenceCheck(table.revocationReference)})`,
    ),
    check(
      "reward_fulfillment_actor_check",
      sql`(${table.fulfilledBy} IS NULL OR ${principalRefCheck(table.fulfilledBy)}) AND (${table.revokedBy} IS NULL OR ${principalRefCheck(table.revokedBy)})`,
    ),
    // The Console and `GET /v1/rewards` filter the Rewards of a Project by
    // method and status.
    index("reward_fulfillment_method_idx").on(
      table.projectId,
      table.method,
      table.status,
    ),
  ],
);

/** One status change of a fulfillment record; append-only (the guards migration). */
export const rewardFulfillmentChange = pgTable(
  "reward_fulfillment_change",
  {
    ...identityFields("rewardFulfillmentChange"),
    fulfillmentId: text("fulfillment_id").notNull(),
    rewardId: text("reward_id").notNull(),
    method: text("method", { enum: fulfillmentMethods }).notNull(),
    fromStatus: text("from_status", { enum: fulfillmentStatuses }),
    toStatus: text("to_status", { enum: fulfillmentStatuses }).notNull(),
    reason: text("reason", { enum: fulfillmentReasons }),
    reference: text("reference"),
    actor: text("actor").$type<PrincipalRef>().notNull(),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull(),
  },
  (table) => [
    foreignKey({
      columns: [table.projectId, table.fulfillmentId, table.rewardId],
      foreignColumns: [
        rewardFulfillment.projectId,
        rewardFulfillment.id,
        rewardFulfillment.rewardId,
      ],
      name: "reward_fulfillment_change_fulfillment_fk",
    }).onDelete("restrict"),
    check(
      "reward_fulfillment_change_reference_check",
      referenceCheck(table.reference),
    ),
    check(
      "reward_fulfillment_change_actor_check",
      principalRefCheck(table.actor),
    ),
    index("reward_fulfillment_change_reward_idx").on(
      table.projectId,
      table.rewardId,
    ),
  ],
);

/**
 * How a Program delivers each benefit kind. Without a row, each kind uses
 * its default: `manual` for cash, `operator` for the others.
 */
export const programDeliverySettings = pgTable(
  "program_delivery_settings",
  {
    ...identityFields("programDeliverySettings"),
    programId: text("program_id").notNull(),
    cashMethod: text("cash_method", { enum: fulfillmentMethods })
      .notNull()
      .default("manual"),
    creditMethod: text("credit_method", { enum: fulfillmentMethods })
      .notNull()
      .default("operator"),
    discountMethod: text("discount_method", { enum: fulfillmentMethods })
      .notNull()
      .default("operator"),
    customMethod: text("custom_method", { enum: fulfillmentMethods })
      .notNull()
      .default("operator"),
  },
  (table) => [
    unique("program_delivery_settings_program_unique").on(
      table.projectId,
      table.programId,
    ),
    foreignKey({
      columns: [table.projectId, table.programId],
      foreignColumns: [program.projectId, program.id],
      name: "program_delivery_settings_program_fk",
    }).onDelete("cascade"),
    check(
      "program_delivery_settings_method_check",
      sql`${table.cashMethod} IN (${sqlList(fulfillmentMethodsByKind.cash)}) AND ${table.creditMethod} IN (${sqlList(fulfillmentMethodsByKind.credit)}) AND ${table.discountMethod} IN (${sqlList(fulfillmentMethodsByKind.discount)}) AND ${table.customMethod} IN (${sqlList(fulfillmentMethodsByKind.custom)})`,
    ),
  ],
);

/** A PostgreSQL `xid8`: the 64-bit ID of a transaction, as a decimal string. */
const xid8 = customType<{ data: string; driverData: string }>({
  dataType: () => "xid8",
});

/**
 * The webhook event outbox. The transaction of each
 * fact inserts its event, so an event exists exactly when its fact committed,
 * and `createdAt` is the time of the fact. `data` is the payload in
 * `apiVersion`; `subjectId` names the object that the event is about. The feed
 * reads events in `(transaction_id, sequence)` order
 * below the snapshot horizon.
 */
export const webhookEvent = pgTable(
  "webhook_event",
  {
    ...identityFields("webhookEvent"),
    type: text("type", { enum: webhookEventTypes }).notNull(),
    apiVersion: text("api_version", { enum: webhookApiVersions }).notNull(),
    subjectId: text("subject_id").notNull(),
    data: jsonb("data").$type<WebhookEvent["data"]>().notNull(),
    transactionId: xid8("transaction_id")
      .notNull()
      .default(sql`pg_current_xact_id()`),
    sequence: bigint("sequence", { mode: "bigint" })
      .notNull()
      .generatedAlwaysAsIdentity(),
  },
  (table) => [
    unique("webhook_event_project_id_unique").on(table.projectId, table.id),
    index("webhook_event_feed_idx").on(
      table.projectId,
      table.transactionId,
      table.sequence,
    ),
    index("webhook_event_subject_idx").on(table.projectId, table.subjectId),
  ],
);

/**
 * A Project's webhook endpoint. The secret signs each
 * delivery. `fulfillmentMode` `on_delivery` records the fulfillment of a
 * Reward when the endpoint answers its `reward.earned` delivery with a 2xx.
 */
export const webhookEndpoint = pgTable(
  "webhook_endpoint",
  {
    ...identityFields("webhookEndpoint"),
    url: text("url").notNull(),
    description: text("description"),
    secret: text("secret").notNull(),
    // After a rotation, deliveries are also signed with the old secret until
    // it expires, so the receiver can switch without a gap.
    previousSecret: text("previous_secret"),
    previousSecretExpiresAt: timestamp("previous_secret_expires_at", {
      withTimezone: true,
    }),
    eventTypes: text("event_types", { enum: webhookEventTypes })
      .array()
      .notNull(),
    // The payload version that the endpoint receives, kept from its creation.
    apiVersion: text("api_version", { enum: webhookApiVersions }).notNull(),
    fulfillmentMode: text("fulfillment_mode", {
      enum: webhookFulfillmentModes,
    })
      .notNull()
      .default("on_delivery"),
    enabled: boolean("enabled").notNull().default(true),
    createdBy: text("created_by").$type<PrincipalRef>().notNull(),
  },
  (table) => [
    unique("webhook_endpoint_project_id_unique").on(table.projectId, table.id),
    check(
      "webhook_endpoint_event_types_check",
      sql`cardinality(${table.eventTypes}) > 0`,
    ),
    check("webhook_endpoint_creator_check", principalRefCheck(table.createdBy)),
  ],
);

/** One event for one endpoint, sent by the referral worker. */
export const webhookDelivery = pgTable(
  "webhook_delivery",
  {
    ...identityFields("webhookDelivery"),
    endpointId: text("endpoint_id").notNull(),
    eventId: text("event_id").notNull(),
    state: text("state", { enum: webhookDeliveryStates })
      .notNull()
      .default("pending"),
    attemptCount: integer("attempt_count").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
    lastAttemptAt: timestamp("last_attempt_at", { withTimezone: true }),
    lastStatusCode: integer("last_status_code"),
    lastError: text("last_error"),
  },
  (table) => [
    unique("webhook_delivery_project_id_unique").on(table.projectId, table.id),
    unique("webhook_delivery_event_unique").on(
      table.projectId,
      table.endpointId,
      table.eventId,
    ),
    foreignKey({
      columns: [table.projectId, table.endpointId],
      foreignColumns: [webhookEndpoint.projectId, webhookEndpoint.id],
      name: "webhook_delivery_endpoint_fk",
    }).onDelete("cascade"),
    foreignKey({
      columns: [table.projectId, table.eventId],
      foreignColumns: [webhookEvent.projectId, webhookEvent.id],
      name: "webhook_delivery_event_fk",
    }).onDelete("restrict"),
    index("webhook_delivery_due_idx")
      .on(table.nextAttemptAt)
      .where(sql`${table.state} = 'pending'`),
    // The Console lists a Project's deliveries, newest first.
    index("webhook_delivery_project_idx").on(
      table.projectId,
      table.createdAt,
      table.id,
    ),
  ],
);

/**
 * One POST of a delivery to its endpoint: when it started,
 * how long it took, and the status code or the error. A request that the
 * sender refused (an SSRF guard, a disabled endpoint) has no status code.
 */
export const webhookDeliveryAttempt = pgTable(
  "webhook_delivery_attempt",
  {
    ...identityFields("webhookDeliveryAttempt"),
    deliveryId: text("delivery_id").notNull(),
    attemptedAt: timestamp("attempted_at", { withTimezone: true }).notNull(),
    durationMs: integer("duration_ms").notNull(),
    statusCode: integer("status_code"),
    error: text("error"),
  },
  (table) => [
    foreignKey({
      columns: [table.projectId, table.deliveryId],
      foreignColumns: [webhookDelivery.projectId, webhookDelivery.id],
      name: "webhook_delivery_attempt_delivery_fk",
    }).onDelete("cascade"),
    check(
      "webhook_delivery_attempt_duration_check",
      sql`${table.durationMs} >= 0`,
    ),
    index("webhook_delivery_attempt_delivery_idx").on(
      table.projectId,
      table.deliveryId,
      table.attemptedAt,
    ),
  ],
);

export const paidHistoryNamespace = pgTable(
  "paid_history_namespace",
  {
    ...identityFields("paidHistoryNamespace"),
    evidenceId: text("evidence_id").notNull(),
    sourceNamespaceId: text("source_namespace_id").notNull(),
  },
  (table) => [
    unique("paid_history_namespace_unique").on(
      table.projectId,
      table.evidenceId,
      table.sourceNamespaceId,
    ),
    foreignKey({
      columns: [table.projectId, table.evidenceId],
      foreignColumns: [paidHistoryEvidence.projectId, paidHistoryEvidence.id],
      name: "paid_history_namespace_evidence_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.projectId, table.sourceNamespaceId],
      foreignColumns: [sourceNamespace.projectId, sourceNamespace.id],
      name: "paid_history_namespace_source_fk",
    }).onDelete("restrict"),
  ],
);

// Project secrets for JWT generation
export const projectSecrets = pgTable(
  "project_secret",
  {
    ...baseFields("projectSecrets"),
    projectId: text("project_id")
      .notNull()
      .references(() => project.id, { onDelete: "cascade" }),
    clientId: text("client_id").notNull(),
    clientSecret: text("client_secret").notNull(),
  },
  // Widget and handoff token verification read the Project's secrets.
  (table) => [index("project_secret_project_id_idx").on(table.projectId)],
);
