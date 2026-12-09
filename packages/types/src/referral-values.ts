import { z } from "zod";

/**
 * The referral domain values that the database, the services, and both API
 * namespaces share. The HTTP contracts that use them are in
 * `@refref/api-contracts`.
 *
 * Every closed value set is one `as const` array here. The Drizzle column of `@refref/coredb` uses the array as its `enum`, the
 * contracts use `z.enum(array)`, and the services compare against it. The
 * `@refref/coredb` README lists the few CHECKs that still spell out a set.
 */

// The non-blank rule is a pattern, not a refine, so the generated OpenAPI
// components keep it. `/\S/` rejects exactly the values that trim() makes empty.
/** Opaque identifiers are compared as supplied; never trim or case-fold them. */
export const referralIdentifierSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/\S/, "Identifier must not contain only whitespace");
/** Canonical fact keys include a prefix in addition to an opaque resource ID. */
export const referralFactKeySchema = z
  .string()
  .min(1)
  .max(525)
  .regex(/\S/, "Fact key must not contain only whitespace");
// Intake stores JavaScript Dates; reject precision that would be silently lost.
export const referralInstantSchema = z.iso
  .datetime({ offset: false })
  .regex(/T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/);
export const minorUnitsSchema = z
  .string()
  .regex(/^(0|[1-9][0-9]*)$/)
  .refine(
    (value) =>
      /^(0|[1-9][0-9]*)$/.test(value) &&
      value.length <= 19 &&
      BigInt(value) <= 9223372036854775807n,
    "Amount must fit a non-negative PostgreSQL bigint",
  );
/** A signed PostgreSQL bigint as a decimal string. */
export const signedMinorUnitsSchema = z
  .string()
  .regex(/^(0|-?[1-9][0-9]*)$/)
  .refine((value) => {
    if (!/^(0|-?[1-9][0-9]*)$/.test(value) || value.length > 20) return false;
    const amount = BigInt(value);
    return amount >= -9223372036854775808n && amount <= 9223372036854775807n;
  }, "Amount must fit a PostgreSQL bigint");
/** Exact non-negative division, rounding a half minor unit upward. */
export function halfUp(numerator: bigint, denominator: bigint): bigint {
  if (numerator < 0n || denominator <= 0n)
    throw new RangeError(
      "Half-up division requires a non-negative numerator and positive denominator.",
    );
  return (2n * numerator + denominator) / (2n * denominator);
}
/** The minor-unit exponent of a currency (USD 2, JPY 0); 2 when unknown. */
export function currencyExponent(currency: string): number {
  try {
    return (
      new Intl.NumberFormat("en", {
        style: "currency",
        currency,
      }).resolvedOptions().maximumFractionDigits ?? 2
    );
  } catch {
    return 2;
  }
}
/**
 * An amount text in major units as minor units, exact and with no floating
 * point: "25.5", 2 → "2550". Undefined when the text is not an amount or has
 * more decimals than `exponent`.
 */
export function majorToMinor(major: string, exponent: number) {
  const match = /^(\d+)(?:\.(\d*))?$/.exec(major.trim());
  if (!match) return undefined;
  const fraction = match[2] ?? "";
  if (fraction.length > exponent) return undefined;
  const digits = `${match[1]}${fraction.padEnd(exponent, "0")}`;
  return digits.replace(/^0+(?=\d)/, "");
}
export const referralCurrencySchema = z.string().regex(/^[A-Z]{3}$/);
/**
 * The first path segments that the redirect service keeps for itself: the
 * health route. No Project slug or referral link slug can take one.
 */
export const reservedReferPaths: ReadonlySet<string> = new Set(["health"]);
/** The length of a new referral code (`newRefCode`). */
export const refCodeLength = 10;
/**
 * The format of a new referral code: `refCodeLength` lowercase letters and
 * digits. A referral link slug never has it, so a code and a vanity link
 * never look the same.
 */
export const refCodePattern = new RegExp(`^[a-z0-9]{${refCodeLength}}$`);
/** A vanity-link path segment: a Project slug or a referral link slug. */
export const referralSlugSchema = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  .refine((slug) => !reservedReferPaths.has(slug), "This slug is reserved.");
/**
 * A referral link slug: a vanity-link path segment that does not have the
 * format of a referral code.
 */
export const referralLinkSlugSchema = referralSlugSchema.refine(
  (slug) => !refCodePattern.test(slug),
  "A slug of 10 letters and digits looks like a referral code. Add a hyphen or change its length.",
);

/**
 * A Project's environment. Each Live Project has one Sandbox
 * Project; an API key has the environment of the Projects it can reach.
 */
export const projectEnvironments = ["sandbox", "live"] as const;
export type ProjectEnvironment = (typeof projectEnvironments)[number];

/**
 * The kind of a participant. The tenant sends it with the external ID, and `(kind, externalId)` names one participant of a Project.
 */
export const participantKinds = ["individual", "group"] as const;
export type ParticipantKind = (typeof participantKinds)[number];
/** The name of each participant kind, as the Console shows it. */
export const participantKindLabels: Record<ParticipantKind, string> = {
  individual: "Person",
  group: "Company",
};

/**
 * The scopes of a Widget JWT. The `scope` claim lists one or more of them,
 * separated by one space (OAuth 2.0 style). `widget:read` gives Widget init
 * and the referrals and Rewards of the participant.
 */
export const widgetScopes = ["widget:read"] as const;
export type WidgetScope = (typeof widgetScopes)[number];

/**
 * The status of a Reward in the Widget's Rewards tab, which the API derives
 * from the void, the net amount, and the fulfillment record.
 */
export const widgetRewardStatuses = [
  "pending",
  "completed",
  "cancelled",
] as const;
export type WidgetRewardStatus = (typeof widgetRewardStatuses)[number];
/**
 * A referral in the Widget: `joined` until it has a Reward of the referrer,
 * `rewarded` with one that is not voided, `cancelled` when all are voided.
 */
export const widgetReferralStatuses = [
  "joined",
  "rewarded",
  "cancelled",
] as const;
export type WidgetReferralStatus = (typeof widgetReferralStatuses)[number];

/** `pending` while a queued item waits; `complete` when its processor is done. */
export const processingStates = ["pending", "complete"] as const;

/**
 * The built-in event types: a `signup` happens once for a
 * participant, and a `purchase` carries economic facts. They are the default
 * of `project.qualifyingEventTypes`, the types that can create a referral
 * A tenant-defined type is any other identifier that
 * `eventTypeSchema` admits. Every Event gets an attribution decision.
 */
export const eventTypes = ["signup", "purchase"] as const;
export type BuiltInEventType = (typeof eventTypes)[number];
export const isBuiltInEventType = (type: string): type is BuiltInEventType =>
  (eventTypes as readonly string[]).includes(type);
/** A tenant-defined event type starts with this prefix; other names are reserved. */
export const customEventTypePrefix = "custom_";
/** The format of every event type; the database CHECK uses the same pattern. */
export const eventTypePattern = /^[a-z][a-z0-9_]{0,63}$/;
/** A built-in type, or a tenant-defined type with the `custom_` prefix. */
export const eventTypeSchema = z
  .string()
  .regex(eventTypePattern)
  .refine(
    (type) =>
      isBuiltInEventType(type) ||
      (type.startsWith(customEventTypePrefix) &&
        type.length > customEventTypePrefix.length),
    `A tenant-defined event type is ${customEventTypePrefix} and a name`,
  );
/**
 * The Program kinds: what a Program is about decides the roles of its rules.
 * Customers of the tenant refer in a `referral` Program, through the Widget.
 * A `loyalty` Program rewards the participant of each Event.
 */
export const programKinds = ["referral", "loyalty"] as const;
export type ProgramKind = (typeof programKinds)[number];
/** A Program of referrers: `referral`, not `loyalty`. */
export const hasReferrers = (kind: ProgramKind) => kind !== "loyalty";
/** The name of each Program kind, as the Console shows it. */
export const programKindLabels: Record<ProgramKind, string> = {
  referral: "Referral",
  loyalty: "Loyalty",
};
/**
 * The lifecycle of a Program: a new Program is a `draft`; publication
 * makes it `active` (shown as "Live"); `paused` and `active` alternate; `ended`
 * is final. Only an `active` Program takes new referrals and enrollments.
 */
export const programStatuses = ["draft", "active", "paused", "ended"] as const;
export type ProgramStatus = (typeof programStatuses)[number];
/** The name of each Program status, as the Console shows it. */
export const programStatusLabels: Record<ProgramStatus, string> = {
  draft: "Draft",
  active: "Live",
  paused: "Paused",
  ended: "Ended",
};
/** The lifecycle actions of a Program and the statuses that each one leaves. */
export const programTransitions = {
  publish: { from: ["draft"], to: "active" },
  pause: { from: ["active"], to: "paused" },
  resume: { from: ["paused"], to: "active" },
  end: { from: ["active", "paused"], to: "ended" },
} as const satisfies Record<
  string,
  { from: readonly ProgramStatus[]; to: ProgramStatus }
>;
export type ProgramTransition = keyof typeof programTransitions;
/**
 * The checks that block publication of a Program: an enabled rule, and a
 * referrer rule in a Program with referrers.
 */
export const programReadinessProblems = [
  "no_enabled_rule",
  "no_referrer_rule",
] as const;
export type ProgramReadinessProblem = (typeof programReadinessProblems)[number];

/** The lifecycle facts of a Subscription; `subscription.started` fixes its origin. */
export const subscriptionFactKinds = [
  "subscription.started",
  "subscription.activated",
  "subscription.paused",
  "subscription.resumed",
  "subscription.cancelled",
  "subscription.resource_mapped",
] as const;
/** The phase in which a Subscription commences. */
export const commencementPhases = ["trial", "active"] as const;
/** The origin of a Subscription: unresolved until its commencement is decided. */
export const subscriptionOriginStates = [
  "unresolved",
  "attributed",
  "unattributed",
] as const;

/** The resource that a Purchase or a Purchase adjustment names. */
export const resourceTypes = ["invoice", "order"] as const;
/** The economic operations on a Purchase. */
export const adjustmentKinds = [
  "refund",
  "dispute_loss",
  "cancellation",
  "restoration",
] as const;

/**
 * What a handle records: the referral clicks of one browser, before RefRef
 * knows who the person is. An app gets the browser's handle.
 */
export const handleKinds = ["browser"] as const;
/**
 * The evidence of a touch: a `click` through a referral link
 * on a handle, a `code` that the referee entered on a fact, or a referral that
 * the tenant `recorded`.
 */
export const touchKinds = ["click", "code", "recorded"] as const;
/** The outcome of a conversion decision; pending is processing state. */
export const attributionOutcomes = ["attributed", "unattributed"] as const;
/** Final attribution decisions, shared by Event decisions and Subscription origins. */
export const attributionReasons = [
  "predates_attribution_policy",
  "predates_recorded_lead",
  "recorded_lead_preserved",
  "latest_eligible_touch",
  // A referral code that the referee entered on the fact.
  "referral_code_on_fact",
  "no_eligible_touch",
  "self_touch_excluded",
  "predates_subscription_commencement",
  "subscription_origin_preserved",
  "existing_customer_excluded",
  // A signup older than its source namespace does not qualify.
  "predates_source_namespace",
  // The type is not in `project.qualifyingEventTypes` and the participant has
  // no referral.
  "not_qualifying_type",
  // An operator voided the referral of the participant: its later facts get
  // no referral, and no new referral forms.
  "referral_voided",
] as const;
export type AttributionReason = (typeof attributionReasons)[number];
/** The one touch selection mode and lead preservation mode of the launch policy. */
export const selectionModes = ["last_touch"] as const;
export const preservationModes = ["preserve_recorded_lead"] as const;

/**
 * The role that a benefit rule credits.
 * `referrer` and `referee` are the parties of a referral; `subject` is the
 * participant of the event in a `loyalty` Program.
 */
export const beneficiaryRoles = ["referrer", "referee", "subject"] as const;
export type BeneficiaryRole = (typeof beneficiaryRoles)[number];
/** The roles that each Program kind admits. */
export const programRoles: Record<ProgramKind, readonly BeneficiaryRole[]> = {
  referral: ["referrer", "referee"],
  loyalty: ["subject"],
};
/** One primary rule for each Program, event type, and role; bonus rules stack. */
export const rulePurposes = ["primary", "bonus"] as const;
/**
 * The benefit that a terms version pays. `credit` is account credit in the
 * operator's product. `custom` is a quantity of one of the Project's custom
 * units, which the operator's product grants.
 */
export const benefitKinds = ["cash", "credit", "discount", "custom"] as const;
export type BenefitKind = (typeof benefitKinds)[number];
/** How a terms version calculates its benefit. */
export const calculations = [
  "fixed",
  "percentage",
  "percentage_discount",
  "fixed_quantity",
] as const;
/** The key of a custom unit, which the operator's product maps. */
export const customUnitKeyPattern = /^[a-z][a-z0-9_]{0,63}$/;
/** The longest key that `customUnitKeyPattern` accepts. */
export const maxCustomUnitKeyLength = 64;
/** The largest quantity of a custom reward. */
export const maxCustomQuantity = 1_000_000_000;
/** The longest `validityDays` of a custom reward: ten years. */
export const maxValidityDays = 3650;
/** The largest `maxRewardsPerBeneficiary` cap of a terms version. */
export const maxRewardsCap = 1_000_000;
/**
 * How a Reward is delivered. The router picks the method at earning from the
 * benefit kind and the Program's delivery settings: `operator` (the
 * operator's product grants it and confirms the grant) or `manual` (the
 * operator records a grant done by hand, or pays cash itself).
 */
export const fulfillmentMethods = ["operator", "manual"] as const;
export type FulfillmentMethod = (typeof fulfillmentMethods)[number];
/** The methods that each benefit kind admits; the first is the default. */
export const fulfillmentMethodsByKind = {
  cash: ["manual"],
  credit: ["operator", "manual"],
  discount: ["operator", "manual"],
  custom: ["operator", "manual"],
} as const satisfies Record<BenefitKind, readonly FulfillmentMethod[]>;
/**
 * The state of the one fulfillment record of a Reward. A cash Reward never
 * moves to a revocation.
 */
export const fulfillmentStatuses = [
  "pending",
  "fulfilled",
  "cancelled",
  "revocation_pending",
  "revoked",
] as const;
export type FulfillmentStatus = (typeof fulfillmentStatuses)[number];

/**
 * Why a fulfillment waits or was cancelled; the Console shows it:
 * `awaiting_operator` (the operator has not confirmed the grant) or
 * `purchase_refunded` (a refund took the whole Reward back).
 */
export const fulfillmentReasons = [
  "awaiting_operator",
  "purchase_refunded",
] as const;
export type FulfillmentReason = (typeof fulfillmentReasons)[number];
/**
 * The types of the webhook event outbox. The
 * transaction of each fact writes its event. A type is only added, never
 * renamed or removed.
 */
export const webhookEventTypes = [
  "participant.created",
  "referral.created",
  "referral.voided",
  "event.recorded",
  "reward.earned",
  "reward.voided",
  "reward.fulfilled",
  "reward.revoked",
] as const;
export type WebhookEventType = (typeof webhookEventTypes)[number];
export type RewardEventType = Extract<WebhookEventType, `reward.${string}`>;
/**
 * The versions of the webhook event payloads. An endpoint
 * keeps the version that was current at its creation. A version changes only
 * by addition; a change that removes or renames a field is a new version.
 */
export const webhookApiVersions = ["2026-10-04"] as const;
export type WebhookApiVersion = (typeof webhookApiVersions)[number];
/** The version that a new endpoint keeps: the latest one. */
export const currentWebhookApiVersion: WebhookApiVersion =
  webhookApiVersions[0];
/**
 * Whether a 2xx to a `reward.earned` delivery records the fulfillment
 * (`on_delivery`), or the product confirms it through the API (`explicit`).
 */
export const webhookFulfillmentModes = ["on_delivery", "explicit"] as const;
/** The state of one webhook delivery. */
export const webhookDeliveryStates = [
  "pending",
  "succeeded",
  "failed",
] as const;
/** How long an allowance pays after its anchor. */
export const durationModes = ["once", "fixed", "lifetime"] as const;
export const roundingPolicies = ["half_up"] as const;
export const refundPolicies = ["proportional"] as const;
/** The anchor of an allowance: unresolved until its first qualified Event. */
export const anchorStates = ["unresolved", "finalized"] as const;
/** What the anchor Event of an allowance is: a `purchase`, or any other Event. */
export const anchorBases = ["event", "purchase"] as const;
/** The result of one reward evaluation. */
export const evaluationOutcomes = ["earned", "no_reward"] as const;
/** Why an operator voided a Reward or a referral. */
export const voidReasonCodes = [
  "fraud",
  "duplicate",
  "operator_error",
  "other",
] as const;

/** The server derives canonical fact keys; signing backends use the same helpers. */
const derivedPurchaseKeyPrefix = (resourceType: string) =>
  `${resourceType}-paid:`;
export const purchaseSourceEventId = (purchase: {
  resourceType: (typeof resourceTypes)[number];
  externalResourceId: string;
}) =>
  `${derivedPurchaseKeyPrefix(purchase.resourceType)}${purchase.externalResourceId}`;
/** Whether a fact key has the prefix of a derived purchase key; only a purchase may use one. */
export const isDerivedPurchaseKey = (sourceEventId: string) =>
  resourceTypes.some((resourceType) =>
    sourceEventId.startsWith(derivedPurchaseKeyPrefix(resourceType)),
  );
/**
 * A participant has one signup, so a signup sent without
 * `sourceEventId` takes this key, derived from its participant. Only such a
 * signup may use the prefix.
 */
const derivedSignupKeyPrefix = "participant-signup:";
export const participantSignupEventId = (participantId: string) =>
  `${derivedSignupKeyPrefix}${participantId}`;
/** Whether a fact key has the prefix of a derived signup key. */
export const isDerivedSignupKey = (sourceEventId: string) =>
  sourceEventId.startsWith(derivedSignupKeyPrefix);
export const commencementSourceFactId = (externalSubscriptionId: string) =>
  `commencement:${externalSubscriptionId}`;

/**
 * Why a pending item waits. Each queue table accepts only its own list, and a
 * complete item has no reason (a CHECK in `@refref/coredb`). The
 * `@refref/referral` README gives what ends each wait.
 */
export const eventProcessingReasons = [
  "awaiting_attribution",
  "fact_in_future",
  "subscription_origin_unresolved",
  "reward_evaluation_pending",
  "historical_attribution_pending",
  "paid_history_incomplete",
  "paid_history_requires_reconciliation",
  "paid_anchor_unresolved",
  "processing_error",
] as const;
export const subscriptionFactProcessingReasons = [
  "awaiting_attribution",
  "fact_in_future",
  "processing_error",
] as const;
export const purchaseAdjustmentProcessingReasons = [
  "adjustment_evaluation_pending",
  "purchase_not_found",
  "adjustment_in_future",
  "restoration_debit_pending",
  "adjustment_requires_reconciliation",
  "processing_error",
] as const;
export type EventProcessingReason = (typeof eventProcessingReasons)[number];
export type SubscriptionFactProcessingReason =
  (typeof subscriptionFactProcessingReasons)[number];
export type PurchaseAdjustmentProcessingReason =
  (typeof purchaseAdjustmentProcessingReasons)[number];

/** Named internal principals; external users and API keys have their own IDs. */
export const systemPrincipals = [
  "worker",
  "redirect",
  "seed",
  "widget",
  "webhook",
] as const;
export type SystemPrincipal = (typeof systemPrincipals)[number];

/** Availability of a verified participant surface. */
export const participantSurfaceStatuses = [
  "ready",
  "pending",
  "sign_in_required",
  "unavailable",
] as const;

/**
 * The resources of a scoped Workspace API key. Each names a
 * group of `/v1` operations; `apiKeyActions` gives the actions of each.
 */
export const apiKeyResources = [
  "intake",
  "participants",
  "programs",
  "referrals",
  "rewards",
  "webhooks",
] as const;
export type ApiKeyResource = (typeof apiKeyResources)[number];

/** The permission presets of a key; `custom` names its permissions. */
export const apiKeyPresets = [
  "integration",
  "read_only",
  "full_access",
  "custom",
] as const;
export type ApiKeyPreset = (typeof apiKeyPresets)[number];

/**
 * The theme tokens of the Widget: the shadcn variable names, without `--`,
 * plus `launcher` and `launcher-foreground`.
 */
export const widgetThemeTokens = [
  "primary",
  "primary-foreground",
  "background",
  "foreground",
  "muted",
  "muted-foreground",
  "accent",
  "accent-foreground",
  "border",
  "input",
  "ring",
  "destructive",
  "success",
  "launcher",
  "launcher-foreground",
] as const;

/** The starting points of a Widget theme. */
export const widgetThemePresets = [
  "default",
  "graphite",
  "indigo",
  "ocean",
  "forest",
  "coral",
  "amber",
  "lilac",
] as const;

/** `auto` follows the background of the host page. */
export const widgetThemeModes = ["auto", "light", "dark"] as const;

/** `inherit` uses the font of the host page. */
export const widgetFonts = ["inherit", "system"] as const;

export const widgetDensities = ["compact", "default", "comfortable"] as const;

/** `none` draws no launcher: a custom trigger or `RefRef.open()` opens it. */
export const widgetLauncherStyles = ["pill", "icon", "tab", "none"] as const;

export const widgetLauncherPositions = [
  "bottom-right",
  "bottom-left",
  "edge-right",
  "edge-left",
] as const;

export const widgetLauncherSizes = ["sm", "md", "lg"] as const;

/** The launcher below 640px: as on desktop, icon only, or hidden. */
export const widgetLauncherMobile = ["same", "icon", "hidden"] as const;

export const widgetLauncherIcons = [
  "gift",
  "heart",
  "star",
  "zap",
  "none",
] as const;

/** The share buttons of the Widget, which the merchant picks and orders. */
export const widgetSharePlatforms = [
  "email",
  "whatsapp",
  "x",
  "linkedin",
  "facebook",
  "telegram",
  "messenger",
  "sms",
  "reddit",
  "threads",
] as const;

/** `mono` draws each mark in the text color; `color` in its brand color. */
export const widgetShareIconStyles = ["mono", "color"] as const;

/** The Workspace roles that have Console access. */
export const workspaceRoles = ["owner", "admin", "member"] as const;

/** Owner or admin: the role that a Console admin operation requires. */
export function isWorkspaceAdmin(role: string | undefined) {
  return role === "owner" || role === "admin";
}
