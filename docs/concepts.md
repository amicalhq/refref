# Concepts

This document describes the domain model of RefRef: the records, their names in the code, and the rules that connect them. Read it before you read the engine in [`packages/referral`](../packages/referral/README.md).

Names in backticks are names of the schema ([`packages/coredb/src/schema.ts`](../packages/coredb/src/schema.ts)), of the closed value sets ([`packages/types/src/referral-values.ts`](../packages/types/src/referral-values.ts)), or of the services. The HTTP contracts of the `/v1` API are in [`packages/api-contracts/src/v1`](../packages/api-contracts/src/v1/index.ts).

## From a click to a Reward

```mermaid
flowchart TD
  click["Visitor opens a referral link<br/>(redirect service)"] --> touch["touch (kind click)<br/>and a signed handoff"]
  touch --> capture["Landing script: POST /v1/capture"]
  capture --> handle["handle<br/>(cookie refref_handle)"]
  handle --> identify["Backend: signup with identify,<br/>or POST /v1/identify"]
  identify --> identification["identification<br/>(handle belongs to a participant)"]
  identification --> intake["Backend: POST /v1/track/events<br/>(event, purchase)"]
  intake --> decision["Attribution pass:<br/>conversionAttribution"]
  decision --> referral["referral<br/>(referrer and referee)"]
  referral --> evaluation["Reward pass:<br/>rewardEvaluation for each benefitRule"]
  evaluation --> reward["earnedReward"]
  reward --> fulfillment["rewardFulfillment<br/>(operator or manual)"]
  reward --> webhook["webhookEvent reward.earned"]
```

Intake stores a fact and answers at once. A worker in the core server ([`apps/core/src/referral-worker.ts`](../apps/core/src/referral-worker.ts)) runs the attribution pass, the Reward pass, the adjustment pass, and the webhook sender.

## Workspace

A Workspace (`workspace`) groups the Console users and owns Projects. It is the `organization` model of Better Auth. A `workspaceMember` row is the membership of one user, with the role `owner`, `admin`, or `member` (`workspaceRoles`). The Console (port 3000) reads and writes through the core server (port 3004), and the auth app (port 3006) signs users in.

### Workspace API keys

A Workspace API key (`apikey`) belongs to a Workspace. A backend sends it in the `x-api-key` header of each `/v1` request to the API (port 3001).

- A key has one environment (`apikey.configId`): `sandbox` or `live`. It reaches only the Projects of that environment, or only the Projects that its permissions name.
- A key has permissions: a list of actions for each resource. A route refuses a key without its permission.

| Resource       | Actions                   |
| -------------- | ------------------------- |
| `intake`       | `write`                   |
| `participants` | `read`, `write`           |
| `programs`     | `read`, `write`           |
| `referrals`    | `read`, `write`, `void`   |
| `rewards`      | `read`, `fulfill`, `void` |
| `webhooks`     | `read`, `write`           |

The presets `integration`, `read_only`, and `full_access` give common sets; `custom` names its own ([`api-key-access.ts`](../packages/types/src/api-key-access.ts)).

## Project

A Project (`project`) is the boundary of one product: every participant, fact, referral, and Reward belongs to one Project, and every query names its Project.

- **Environments.** `project.environment` is `sandbox` or `live` (`projectEnvironments`). RefRef creates a Live Project and its Sandbox Project together (`insertProject` in [`programs.ts`](../packages/referral/src/programs.ts)). The Sandbox names its Live Project in `liveProjectId`. Each one has its own data, slug, and client secret.
- **Project client secret.** `projectSecrets.clientSecret` is a secret of one Project. The backend of the Project signs Widget JWTs with it. RefRef signs the handoff of a click with it. Keep it on a trusted backend only. A rotation replaces it at once.
- **Qualifying event types.** `project.qualifyingEventTypes` lists the Event types that can create a referral. The default is `signup` and `purchase`.
- **Source namespace.** A `sourceNamespace` scopes the keys of facts. A request never names one: the API puts each `/v1` fact in the API source of the Project.

## Program

A Program (`program`) is a reward configuration of a Project. Its `kind` decides who earns (`programKinds`).

| Kind       | Who earns                                                                               | Roles of its rules    |
| ---------- | --------------------------------------------------------------------------------------- | --------------------- |
| `referral` | Customers refer other people. A referral connects a referrer and a referee.             | `referrer`, `referee` |
| `loyalty`  | The participant of each Event earns. There is no referrer, no code, and no attribution. | `subject`             |

### Program lifecycle

`program.status` is one of `programStatuses`. The transitions are in `programTransitions`, and [`program-lifecycle.ts`](../packages/referral/src/program-lifecycle.ts) applies them.

| Action    | From               | To       | Effect                                                                                   |
| --------- | ------------------ | -------- | ---------------------------------------------------------------------------------------- |
| `publish` | `draft`            | `active` | Sets `startDate`. Needs an enabled rule, and a referrer rule in a `referral` Program.    |
| `pause`   | `active`           | `paused` | No new referrals and enrollments. Earlier referrals continue to earn.                    |
| `resume`  | `paused`           | `active` | The Program is active again.                                                             |
| `end`     | `active`, `paused` | `ended`  | Final. Sets `endDate`. Later Events earn nothing. Earned Rewards stay and are delivered. |

Only an `active` Program takes new referrals and new enrollments. An `ended` Program is read-only.

`program.config` holds the landing page of the Program (`brandConfig.landingPageUrl`), the Widget settings (`widgetConfig`), and `enrollAtSignup`. A `referral` Program without a landing page shares its code and no link.

## Participant

A participant (`participant`) is an external party of a Project: a customer or a customer account.

- `kind` is `individual` or `group` (`participantKinds`). It never changes.
- The Project names a participant by `(kind, externalId)`. `(individual, "42")` and `(group, "42")` are two participants.
- A trusted call that names an unknown participant creates it. Intake, identification, enrollment, and `PUT /v1/participants` do this. `PUT /v1/participants` also writes `name` and `email`.
- RefRef never matches or merges participants, and never matches by email.
- **Actor.** A fact can name an actor (`actorParticipantId`): the individual who acted for the participant of the fact. The actor never changes attribution.
- **Rekey.** `POST /v1/participants/rekey` renames a participant to a new `externalId`. A `participantRekey` row retires the old ID. The retired ID continues to name the same participant, and never names another one.

Source: [`participants.ts`](../packages/referral/src/participants.ts), [`registration.ts`](../packages/referral/src/registration.ts).

## Enrollment, referral codes, and vanity links

- **Enrollment.** A `programEnrollment` is the interval `[startsAt, endsAt)` of one participant in one Program. The intervals of one participant in one Program do not overlap, and at most one is open. A participant can have enrollments in several Programs at the same time. A new enrollment needs an `active` Program.
- **Enrollment at signup.** When a new account is identified, RefRef enrolls the participant in each `active` `referral` Program whose `enrollAtSignup` is not false ([`signup-enrollment.ts`](../packages/referral/src/signup-enrollment.ts)). Widget init also enrolls a participant that was never enrolled in its Program. An ended enrollment stays ended.
- **Referral code.** A `referralCode` is the public code of one participant in one `referral` Program: 10 lowercase letters and digits (`refCodePattern`), unique in all of RefRef. An enrollment in a `referral` Program brings the code. The code stays after the enrollment ends, and a new enrollment uses it again. A `loyalty` Program has no codes.
- **Vanity link.** A `referralLink` is a slug of a Project that points to one code. It never changes its code. It can name a `destinationUrl` on a host of the Project.

The redirect service ([`apps/refer/src/routes/r.ts`](../apps/refer/src/routes/r.ts), port 3002) serves two paths: `/<code>` and `/<project-slug>/<link-slug>`. It sends the visitor to the `to` deep link, else to the destination of the link, else to the landing page of the Program. A page on a host that is not a host of the Project is ignored.

## Handle

A handle (`handle`) is the record of the referral clicks of one browser before RefRef knows the person. Its `kind` is `browser` (`handleKinds`).

1. At an arrival, the redirect service records a `click` touch and adds a signed handoff to the landing URL (`refref_handoff`).
2. The landing script ([`packages/attribution-script`](../packages/attribution-script/README.md)) posts the handoff to `POST /v1/capture`. The handoff is the credential; the browser holds no key.
3. RefRef attaches the click to the open handle of the browser, or starts a new handle (`captureHandle` in [`capture.ts`](../packages/referral/src/capture.ts)). A click attaches to one handle once.
4. The script keeps the ID of the handle in the first-party cookie `refref_handle`.

Only RefRef creates a handle. An identified handle is closed: a later click in that browser starts a new handle, which records the closed one in `replacesHandleId`.

## Touch

A touch (`touch`) is one piece of referral evidence with its time. Each touch names the referrer side: the code (`refCodeId`), the code owner (`participantId`), the enrollment of the owner (`enrollmentId`), and the Program.

| `touch.kind` | Evidence                                                              | Created by                                                       |
| ------------ | --------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `click`      | An arrival through a code link or a vanity link, attached to a handle | The redirect service (`createTouch`)                             |
| `code`       | A referral code that the referee entered, sent as `refCode` on a fact | Event intake ([`events.ts`](../packages/referral/src/events.ts)) |
| `recorded`   | A referral that the Project already knows                             | `POST /v1/referrals` (`recordReferral`)                          |

RefRef records a `click` or a `code` touch only when the code owner has an enrollment that contains the time of the touch, in an `active` Program. A fact carries at most one code. A touch is append-only, except for the one attachment of a click to its handle.

## Identification

An identification (`identification`) says that a handle belongs to a participant. The backend of the Project sends it once, at the identity moment: the creation of the account or of the group. Sign-in and later sessions do not identify.

- Send it with the signup (`identify: { handle }` on `POST /v1/track/events`), or with `POST /v1/identify`.
- `identifiedAt` ends the click window of the handle.
- A handle is identified once. The same participant again returns the first result. Another participant gets `conflict`.
- A fact carries no browser data. A fact uses the identifications that RefRef received at or before the fact.

Source: [`identify.ts`](../packages/referral/src/identify.ts).

## Reference

A reference (`reference`) is a temporary key for a flow that starts before the account exists, for example a digest of a magic-link token. `POST /v1/identify` has three forms:

| Body                          | Effect                                                                   |
| ----------------------------- | ------------------------------------------------------------------------ |
| `handle` and `participant`    | Identifies the handle to the participant.                                |
| `handle` and `reference`      | Identifies the handle to the reference, when the flow starts.            |
| `reference` and `participant` | Resolves the reference once to the participant, when the account exists. |

The handles of a resolved reference belong to its participant. A reference expires at `expiresAt`: 24 hours after the receipt by default, and at most 90 days. A key is never used again.

## Events and other facts

A fact is a statement of the Project backend about a participant. Each fact has a key in its source and a hash of its business fields (`factsHash`).

### Event

An `event` records one Event of a participant. `POST /v1/track/events` accepts every type ([`intake.ts`](../packages/api-contracts/src/v1/intake.ts)).

| `event.type` | Meaning                                                                                                     |
| ------------ | ----------------------------------------------------------------------------------------------------------- |
| `signup`     | The creation of the account. A participant has one signup. Only a signup can carry `identify`.              |
| `purchase`   | A paid invoice or order. It carries the economic facts in `purchase`.                                       |
| `custom_*`   | A type that the Project defines, such as `custom_demo_booked`. Other names without the prefix are reserved. |

RefRef refuses a `custom_*` type that is not a qualifying type of the Project and that no benefit rule names. `event.qualifying` stores whether the type was in `project.qualifyingEventTypes` when the Event arrived. Only a qualifying Event can create a referral; an Event of any type can use an existing referral.

### Purchase

A `purchase` row holds the economic facts of a `purchase` Event: the resource (`resourceType` `invoice` or `order`, and `externalResourceId`), `paidAt`, `currency`, `currencyExponent`, `paidAmountMinor`, and `commissionableAmountMinor`. A percentage Reward uses `commissionableAmountMinor`. The key of the Event is derived from the resource, so one resource is one Purchase.

### Purchase adjustment

A `purchaseAdjustment` (`POST /v1/purchase-adjustments`) is an economic operation on a Purchase. Its key is `externalOperationId`.

| `kind`         | Meaning                                 |
| -------------- | --------------------------------------- |
| `refund`       | Money returned to the customer          |
| `dispute_loss` | A lost payment dispute                  |
| `cancellation` | A cancelled invoice or order            |
| `restoration`  | The reversal of one of the three debits |

An adjustment changes the monetary Rewards of its Purchase in proportion (`refundPolicy` `proportional`). Each change is a `rewardAdjustment` row with a signed amount. A full refund also takes back a delivered Reward that is not cash. An adjustment never reopens an allowance. Source: [`adjustments.ts`](../packages/referral/src/adjustments.ts).

### Subscription and Subscription facts

A `subscription` holds the origin of one Subscription of a participant, named by `externalSubscriptionId`. A `subscriptionFact` (`POST /v1/subscriptions/facts`) is one lifecycle fact (`subscriptionFactKinds`): `subscription.started`, `subscription.activated`, `subscription.paused`, `subscription.resumed`, `subscription.cancelled`, or `subscription.resource_mapped`.

- `subscription.started` is the commencement. It has a `commencementPhase` (`trial` or `active`), and it qualifies as a `purchase` does.
- The commencement fixes the origin: `originState` goes from `unresolved` to `attributed` or `unattributed` (`subscriptionOriginStates`).
- A later purchase of the Subscription (a renewal) inherits the origin. It needs no new touch.

Source: [`subscriptions.ts`](../packages/referral/src/subscriptions.ts).

### Paid-history evidence

A `paidHistoryEvidence` row (`POST /v1/evidence/paid-history`) is a proof of the purchases of one participant in a period: `coveredFrom`, `coveredThrough`, `complete`, and the list `purchaseKeys`. RefRef uses it to find the first purchase of a referee, which anchors an allowance, when purchases can arrive late or out of order. Until the history is complete, the Event waits with a pending reason. Source: [`evidence.ts`](../packages/referral/src/evidence.ts), [`history.ts`](../packages/referral/src/history.ts).

## Referral

A `referral` is the preserved relationship between two participants in a `referral` Program. It names the Program, the enrollment, the selected touch, and its `touchKind`.

- The **referrer** (`referrerParticipantId`) is the enrolled participant that owns the code of the touch.
- The **referee** (`refereeParticipantId`) is the participant of the binding fact (`bindingEventId` or `bindingSubscriptionFactId`).
- Referrer and referee are roles on this row, not records. They are always two participants: a self touch never binds.
- A referee has at most one referral in a Project (`referral_referee_unique`). Later facts of the referee use it.
- A recorded referral (`POST /v1/referrals`) has no binding fact. Facts that RefRef receives after the record use it.

## Attribution

Attribution decides which referral a fact belongs to ([`attribution.ts`](../packages/referral/src/attribution.ts), [`processing.ts`](../packages/referral/src/processing.ts)).

- **Decision.** Every Event gets one `conversionAttribution` row: an `outcome` (`attributed` or `unattributed`), a `reason`, the `referralId` if any, and the `inputs` of the decision.
- **Acquisition.** An `acquisition` row keeps the first accepted Event of a participant with a qualifying type. A participant has one.
- **Attribution policy.** An `attributionPolicyVersion` is an immutable version of the policy of a Project: `windowDays` (default 90), `refereeMustBeNew`, `selectionMode` (`last_touch`), and `preservationMode` (`preserve_recorded_lead`). `POST /v1/attribution/policies` publishes the next version. A fact uses the version in effect when the fact occurred.

The binding rules for a fact of a referee without a referral:

1. The fact must have a qualifying type.
2. The candidates are the `code` touch of the fact, and the `click` touches on the handles identified to the participant.
3. A touch is eligible when it is at most `windowDays` old, the enrollment of the code owner contains it, and the Program is `active`. The window of a click ends at the identification of its handle.
4. A touch of a code that the participant owns is a self touch. It is not eligible.
5. An eligible code wins. Else the latest eligible click wins. RefRef then creates the `referral`.

| `reason` (`attributionReasons`)      | Meaning                                                               |
| ------------------------------------ | --------------------------------------------------------------------- |
| `latest_eligible_touch`              | Attributed: a new referral from the latest eligible click.            |
| `referral_code_on_fact`              | Attributed: a new referral from the code on the fact.                 |
| `recorded_lead_preserved`            | Attributed: the fact uses the existing referral of the referee.       |
| `subscription_origin_preserved`      | A purchase of a Subscription inherits the origin of the Subscription. |
| `no_eligible_touch`                  | No candidate touch is eligible.                                       |
| `self_touch_excluded`                | The only eligible touches are self touches.                           |
| `not_qualifying_type`                | The type does not qualify, and the participant has no referral.       |
| `existing_customer_excluded`         | `refereeMustBeNew` is set, and the purchase is not the first order.   |
| `predates_attribution_policy`        | The fact occurred before the first policy version.                    |
| `predates_recorded_lead`             | The fact occurred or arrived before the binding of the referral.      |
| `predates_subscription_commencement` | The purchase occurred before the commencement of its Subscription.    |
| `predates_source_namespace`          | The signup is older than its source: an account that existed before.  |
| `referral_voided`                    | An operator voided the referral of the participant.                   |

### Pending reasons

A pending fact is not an unattributed fact. Each pending item has a `processingReason`, and a retry time with a backoff ([`queue.ts`](../packages/referral/src/queue.ts)).

| Item                 | Reasons                                                                                                                                                                                                                                                    |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `event`              | `awaiting_attribution`, `fact_in_future`, `subscription_origin_unresolved`, `reward_evaluation_pending`, `historical_attribution_pending`, `paid_history_incomplete`, `paid_history_requires_reconciliation`, `paid_anchor_unresolved`, `processing_error` |
| `subscriptionFact`   | `awaiting_attribution`, `fact_in_future`, `processing_error`                                                                                                                                                                                               |
| `purchaseAdjustment` | `adjustment_evaluation_pending`, `purchase_not_found`, `adjustment_in_future`, `restoration_debit_pending`, `adjustment_requires_reconciliation`, `processing_error`                                                                                       |

## Benefit rule

A `benefitRule` is the stable identity of one benefit of a Program. It never changes, except for its label `name`.

- `eventType`: the Event type that the rule evaluates.
- `beneficiaryRole`: `referrer` or `referee` in a `referral` Program, `subject` in a `loyalty` Program (`programRoles`).
- `purpose`: `primary` or `bonus`. A Program has one `primary` rule for each Event type and role. `bonus` rules add to it.

Source: [`terms.ts`](../packages/referral/src/terms.ts).

## Reward terms versions

A `rewardTermsVersion` is an immutable version of the configuration of a rule. A new version takes effect at its publication. RefRef evaluates an Event with the version that was in effect when the Event occurred.

| `benefitKind` | `calculation`           | Value                                                           |
| ------------- | ----------------------- | --------------------------------------------------------------- |
| `cash`        | `fixed` or `percentage` | `fixedAmountMinor` and `currency`, or `rateBps` of the Purchase |
| `credit`      | `fixed` or `percentage` | Account credit in the product of the Project                    |
| `discount`    | `percentage_discount`   | `rateBps`; it has no amount                                     |
| `custom`      | `fixed_quantity`        | `quantity` of a custom unit, with optional `validityDays`       |

A `percentage` needs the `purchase` type. A `referee` rule cannot pay `cash`. `enabled` turns a rule off without a delete. Each version also has `durationMode`, `maxRewardsPerBeneficiary`, `roundingPolicy` (`half_up`), and `refundPolicy` (`proportional`).

## Allowance and caps

A `benefitAllowance` holds the limit of one rule for one participant: the referee for a `referrer` or `referee` rule, the subject for a `subject` rule. Its anchor is the first qualified Event (`anchorState` `unresolved`, then `finalized`). For a `purchase` rule, the anchor is the first purchase, which paid-history evidence can prove.

| `durationMode` | The rule earns                                            |
| -------------- | --------------------------------------------------------- |
| `once`         | One time, on the anchor Event                             |
| `fixed`        | On each Event in `durationMonths` months after the anchor |
| `lifetime`     | On each Event after the anchor                            |

A `discount` is always earned once. A rule edit, a refund, and a void never reset an allowance.

The cap `maxRewardsPerBeneficiary` limits how many Rewards one beneficiary earns from one rule, in all its versions. `benefitCapUsage` holds the count: earning increments it under a row lock, and a void decrements it ([`caps.ts`](../packages/referral/src/caps.ts)).

## Earned Reward

The Reward pass ([`earning.ts`](../packages/referral/src/earning.ts)) evaluates each rule of an Event. The `referrer` and `referee` rules are those of the Program of the attributed decision. The `subject` rules are those of each `loyalty` Program in which the participant is enrolled at the Event.

- A `rewardEvaluation` records each evaluation: the rule, the terms version, the `outcome` (`earned` or `no_reward`), a `reason`, and a `calculationSnapshot`. The `no_reward` reasons include `referrer_not_enrolled`, `once_allowance_consumed`, `outside_reward_period`, `beneficiary_cap_reached`, and `amount_zero`.
- An `earnedReward` is the result of an `earned` evaluation. It credits `beneficiaryParticipantId`: the referrer of the referral, or the participant of the Event. It keeps `benefitKind`, `amountMinor` and `currency` for a monetary Reward, and a `typedBenefitSnapshot` for a discount or a custom Reward.
- A referrer earns only while it has an open enrollment in the Program when RefRef evaluates the Event.
- **The ledger.** `rewardLedger` ([`ledger.ts`](../packages/referral/src/ledger.ts)) is the one read projection of Rewards. It gives each Reward with its void, its fulfillment record, and its net amount: the amount plus its `rewardAdjustment` rows, or 0 after a void.

## Voids

An operator can void a Reward or a referral, with a `reasonCode` (`fraud`, `duplicate`, `operator_error`, or `other`) and a text reason. A void is final and append-only.

- `rewardVoid` (`POST /v1/rewards/{rewardId}/void`) voids one `earnedReward`. The Reward row stays. Its net amount becomes 0, its cap slot becomes free, its allowance stays used, and later adjustments skip it ([`rewards.ts`](../packages/referral/src/rewards.ts)).
- `referralVoid` (`POST /v1/referrals/{referralId}/void`) voids one `referral` and each of its Rewards. The referral row stays. Later facts of the referee get the decision `referral_voided`, and no new referral forms for the referee ([`referral-void.ts`](../packages/referral/src/referral-void.ts)).

## Fulfillment

Fulfillment is the delivery of a Reward. Each Reward gets one `rewardFulfillment` record when it is earned, and each status change appends a `rewardFulfillmentChange` ([`fulfillment.ts`](../packages/referral/src/fulfillment.ts), [`delivery.ts`](../packages/referral/src/delivery.ts)).

| `method`   | Who delivers                                                                        | Benefit kinds                  |
| ---------- | ----------------------------------------------------------------------------------- | ------------------------------ |
| `operator` | The product of the Project grants the Reward, then confirms the grant to RefRef.    | `credit`, `discount`, `custom` |
| `manual`   | An operator grants the Reward by hand, or pays cash, and records it in the Console. | All four                       |

**Delivery settings.** `programDeliverySettings` sets the method of each benefit kind in a Program. Without a row, `cash` uses `manual` and the other kinds use `operator`. A change applies to Rewards earned after it.

| `status`             | Meaning                                               | Next statuses            |
| -------------------- | ----------------------------------------------------- | ------------------------ |
| `pending`            | The record waits for the grant (`awaiting_operator`). | `fulfilled`, `cancelled` |
| `fulfilled`          | The grant is recorded.                                | `revocation_pending`     |
| `cancelled`          | A void came before the grant. Final.                  | None                     |
| `revocation_pending` | A granted Reward must be taken back.                  | `revoked`                |
| `revoked`            | The removal is recorded. Final.                       | None                     |

- `POST /v1/rewards/{rewardId}/fulfillment` records a grant, and `POST /v1/rewards/{rewardId}/revocation` records a removal. The Reward ID is the idempotency key.
- A void, or a full refund (`purchase_refunded`), moves a granted Reward that is not cash to `revocation_pending`. A cash Reward is never revoked.

**Custom units.** A `customUnit` is a unit of the product of the Project that a `custom` Reward grants, for example the key `storage_mb` with the name "MB of storage". A Project has one list of units for all its Programs. The `key` is fixed when terms use the unit; the names are labels ([`custom-units.ts`](../packages/referral/src/custom-units.ts)).

## Outbound webhooks

RefRef sends the facts of a Project to the endpoints of that Project ([`webhook-events.ts`](../packages/referral/src/webhook-events.ts), [`webhooks.ts`](../packages/referral/src/webhooks.ts)).

- **Outbox.** The transaction of each fact inserts its `webhookEvent`. An event exists exactly when its fact committed. `GET /v1/webhook-events` reads the events as a feed, in commit order.
- **Event types** (`webhookEventTypes`): `participant.created`, `referral.created`, `referral.voided`, `event.recorded`, `reward.earned`, `reward.voided`, `reward.fulfilled`, and `reward.revoked`. A type is only added, never renamed.
- **Endpoint.** A `webhookEndpoint` has a `url`, the `eventTypes` that it subscribes to, a `secret`, and an `apiVersion` that it keeps from its creation. Create one in the Console or with `POST /v1/webhook-endpoints`.
- **Signing.** Each request has the headers `webhook-id`, `webhook-timestamp`, and `webhook-signature`. A signature is `v1,` and the base64 HMAC-SHA256 of `<id>.<timestamp>.<body>`. After a rotation of the secret, the old secret also signs for 24 hours.
- **Retries.** A `webhookDelivery` is one event for one endpoint, sent at least once. A failed attempt waits 30 seconds, then two times longer each attempt up to one hour, for about 72 hours. Each POST is a `webhookDeliveryAttempt`. A delivery can be sent again from the Console.
- **Private-address guard.** The sender refuses `http` URLs and private, loopback, and link-local addresses ([`private-address.ts`](../packages/referral/src/private-address.ts)). It checks the resolved addresses at each delivery, connects only to a checked address, and follows no redirect.
- **Fulfillment by webhook.** `webhookEndpoint.fulfillmentMode` is `explicit` or `on_delivery` (`webhookFulfillmentModes`). With `on_delivery`, a 2xx answer to a `reward.earned` delivery records the fulfillment of a Reward with the method `operator`. A 202 answer acknowledges the event and records no fulfillment. With `explicit`, the product calls the fulfillment route.

## Referral Widget

The Referral Widget ([`packages/widget`](../packages/widget/README.md)) is an embeddable panel. It shows one participant its referral link or code, the share buttons, and its referrals and Rewards. The assets server (port 3005) serves its bundle and the landing script. The demo store (port 3003) shows both in a page.

- **Widget JWT.** The backend of the Project signs an HS256 JWT with the Project client secret. The claims are `programId`, `sub` (the `externalId` of the participant), `participantKind`, `scope`, an optional `email`, and an `exp` at most 3 hours after `iat`. The `aud` is `refref-widget`. The token names no Project: the Program gives the Project and its secret ([`jwt-auth.ts`](../apps/api/src/plugins/jwt-auth.ts)).
- **Scope.** `widget:read` (`widgetScopes`) is the one scope. Each Widget route needs it.
- **Init.** `POST /v1/widget/init` resolves or creates the participant, and enrolls it when it was never enrolled and the Program is `active`. For an enrolled participant, it returns the Widget settings, the link or the code, the brand of the Project, and the terms in force of the Program. A participant without an open enrollment gets the status `not_enrolled`. Init records no fact, and the Widget shows only a `referral` Program ([`widget.ts`](../packages/referral/src/widget.ts)).
- **Referrals.** `GET /v1/widget/referrals` lists the referrals where the participant is the referrer. A referral is `joined`, `rewarded`, or `cancelled` (`widgetReferralStatuses`).
- **Rewards.** `GET /v1/widget/rewards` lists the Rewards that credit the participant, as the referrer or as the referee ([`widget-activity.ts`](../packages/referral/src/widget-activity.ts)).

| Widget Reward status (`widgetRewardStatuses`) | Source                                                                                 |
| --------------------------------------------- | -------------------------------------------------------------------------------------- |
| `pending`                                     | Fulfillment `pending`                                                                  |
| `completed`                                   | Fulfillment `fulfilled`                                                                |
| `cancelled`                                   | A void, a net amount of 0, or fulfillment `cancelled`, `revocation_pending`, `revoked` |

## Guarantees

- **Idempotent intake.** Each fact has a key in its source: `sourceEventId`, the resource of a purchase, `sourceFactId`, or `externalOperationId`. A retry with the same facts returns the stored result. Different facts with the same key return `facts_conflict`.
- **Append-only facts.** Events, Purchases, touches, identifications, referrals, decisions, evaluations, Rewards, adjustments, and voids are never rewritten. Database guards in [`packages/coredb`](../packages/coredb/README.md) enforce this below the services.
- **One referral for each referee.** `referral_referee_unique` allows one referral for a referee in a Project, also when two facts arrive at the same time.
- **Immutable terms.** A terms version and a policy version never change. A fact is evaluated with the versions in effect when it occurred, so an edit never changes an earned Reward.
- **Integer minor units.** Every amount is an integer in the minor units of its currency. A calculation rounds one time, half-up, and never converts a currency.
