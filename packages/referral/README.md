# @refref/referral

The referral engine of RefRef: the services that accept facts, decide which referral a fact belongs to, and earn Rewards from it. The API and the Console server call the same services, so each rule lives in one place.

Each operation takes `(principal, input)`, validates the input with a shared contract (of `@refref/api-contracts` or of this package), and returns an [Effect](https://effect.website) that needs the `Database` service of `@refref/coredb`. The principal comes from the authenticated request, never from the body. `operation()` in [`service.ts`](src/service.ts) finds the Project in the Workspace of the principal before any work runs, and every query names its Project. An API key reaches only the Projects of its environment (`sandbox` or `live`). A failure is a `ReferralError` with a code (`invalid`, `not_found`, `conflict`, `facts_conflict`, and others) that the HTTP layer maps to an API error.

## What the engine decides

1. **Who a party is.** A `participant` is an `individual` or a `group` that the tenant names by `(kind, externalId)`. A call that names an unknown participant creates it. RefRef never matches or merges participants, and never matches by email. A rekey renames a participant; the retired ID keeps naming it.
2. **What a browser clicked.** The redirect service records a `click` touch for a referral code or a vanity link (`createTouch`). The landing script exchanges the handoff of the click for a handle (`captureHandle`), which is the record of one browser before RefRef knows the person. The backend of the Project identifies the handle to a participant once, when the account is created (`identifyHandle`).
3. **Which referral a fact belongs to.** Each Event and each Subscription fact gets one decision (`conversionAttribution`). A fact of a qualifying type from a referee without a referral binds one: an eligible referral code on the fact wins, else the latest eligible click, inside the window of the attribution policy and inside an enrollment of the code owner. A self touch never binds. The `referral` then stays: later facts of the referee use it, and renewals inherit the origin of their Subscription.
4. **Which Rewards a fact earns.** Each benefit rule of the Program evaluates the Event with the terms version that was in effect when the Event occurred. The evaluation checks the enrollment of the referrer, the paid history of the referee, the allowance of the rule (once, a fixed period, or lifetime), and the cap of the beneficiary, then writes a `rewardEvaluation` and, when it earns, an `earnedReward`.
5. **What changes a Reward later.** A refund, a dispute loss, or a cancellation of a Purchase adjusts its monetary Rewards in proportion. An operator can void a Reward or a whole referral. Neither one reopens an allowance.
6. **How a Reward is delivered.** Each Reward has one fulfillment record. The operator of the Project grants the Reward in its own product (`operator`) or by hand (`manual`), and records the grant through the API, the Console, or a webhook endpoint that fulfills on delivery.

## Flow of a fact

```mermaid
flowchart LR
  intake["Intake\n(events, subscriptions,\nadjustments)"] --> attribution["Attribution pass\n(processAttributionBatch)"]
  attribution --> earning["Reward pass\n(processRewardBatch)"]
  earning --> fulfillment["Fulfillment record\n(operator, manual)"]
  intake --> adjustments["Adjustment pass\n(processAdjustmentBatch)"]
  adjustments --> earning
  earning --> webhooks["Webhook outbox\n(processWebhookBatch)"]
```

Intake stores a fact and answers at once. A worker runs the passes; each pass takes the due pending items of a Project, in order, and each item runs in its own savepoint. A pass is safe to run again, and several workers can run at the same time.

## Modules

| Module                                                                                                                         | Responsibility                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| [`service.ts`](src/service.ts), [`transaction-retry.ts`](src/transaction-retry.ts)                                             | Principals, `ReferralError`, the scoped transaction of an operation, fact fingerprints, and the retry after a deadlock.                 |
| [`participants.ts`](src/participants.ts), [`registration.ts`](src/registration.ts)                                             | Participant creation, the participant locks, `PUT /v1/participants`, and rekey.                                                         |
| [`capture.ts`](src/capture.ts), [`tokens.ts`](src/tokens.ts), [`identify.ts`](src/identify.ts)                                 | Clicks, the handoff exchange, handles, identifications, and references.                                                                 |
| [`events.ts`](src/events.ts), [`subscriptions.ts`](src/subscriptions.ts), [`evidence.ts`](src/evidence.ts)                     | Intake of Events, Subscription facts, and paid-history proofs. [`intake.ts`](src/intake.ts) exports the intake operations together.     |
| [`attribution.ts`](src/attribution.ts), [`processing.ts`](src/processing.ts), [`queue.ts`](src/queue.ts)                       | The binding rules, the attribution pass, and the queue of pending items with its wakes.                                                 |
| [`recorded-referrals.ts`](src/recorded-referrals.ts), [`referral-void.ts`](src/referral-void.ts)                               | A referral that the tenant records, and the void of a referral.                                                                         |
| [`terms.ts`](src/terms.ts), [`qualification.ts`](src/qualification.ts), [`calculations.ts`](src/calculations.ts)               | Benefit rules, immutable terms versions, and the amount of a benefit.                                                                   |
| [`earning.ts`](src/earning.ts), [`history.ts`](src/history.ts), [`caps.ts`](src/caps.ts)                                       | The reward pass, the paid anchor of an allowance, and the cap of a beneficiary.                                                         |
| [`adjustments.ts`](src/adjustments.ts), [`rewards.ts`](src/rewards.ts), [`ledger.ts`](src/ledger.ts)                           | Purchase adjustments, Reward voids, and `rewardLedger`, the one read projection of Rewards with their net amounts.                      |
| [`fulfillment.ts`](src/fulfillment.ts), [`delivery.ts`](src/delivery.ts)                                                       | The fulfillment record and its status changes, the public form of a Reward, and the operations that record a grant or a revocation.     |
| [`delivery-settings.ts`](src/delivery-settings.ts), [`custom-units.ts`](src/custom-units.ts)                                   | The delivery method of each benefit kind in a Program, and the units of custom Rewards.                                                 |
| [`programs.ts`](src/programs.ts), [`program-lifecycle.ts`](src/program-lifecycle.ts)                                           | Projects, attribution policies, enrollments, referral codes, vanity links, and the lifecycle of a Program (draft, live, paused, ended). |
| [`program-duplicate.ts`](src/program-duplicate.ts), [`signup-enrollment.ts`](src/signup-enrollment.ts)                         | A copy of a Program as a draft, and enrollment at sign-up.                                                                              |
| [`links.ts`](src/links.ts), [`link-destinations.ts`](src/link-destinations.ts)                                                 | The Console reads and edits of vanity links, and the pages that a link can open.                                                        |
| [`widget.ts`](src/widget.ts), [`widget-activity.ts`](src/widget-activity.ts), [`offers.ts`](src/offers.ts)                     | Widget init, the referrals and Rewards of the Widget, and the terms in force of a Program.                                              |
| [`webhook-events.ts`](src/webhook-events.ts), [`webhooks.ts`](src/webhooks.ts), [`private-address.ts`](src/private-address.ts) | The webhook event outbox, endpoints, signed deliveries with retries, and the guard that refuses private addresses.                      |
| [`console.ts`](src/console.ts), [`management.ts`](src/management.ts), [`catalog.ts`](src/catalog.ts)                           | The Console reads, the managed Program operations, and the catalog of the `/v1` management routes.                                      |
| [`seed.ts`](src/seed.ts)                                                                                                       | A repeatable demo configuration.                                                                                                        |

[`index.ts`](src/index.ts) exports the operations that the apps call.

## Guarantees

- **Idempotent intake.** Each fact has a key in its source (`sourceEventId`, the resource of a purchase, `externalOperationId`). The key identifies a hash of the business facts: a retry with the same facts returns the stored result, and other facts under the same key return `facts_conflict`.
- **Append-only history.** Events, Purchases, touches, identifications, referrals, decisions, evaluations, Rewards, adjustments, and voids are never rewritten. Database guards in `@refref/coredb` enforce this below the services.
- **One referral for each referee** in a Project (`referral_referee_unique`), also when two facts race.
- **Immutable terms.** A terms version takes effect at its publication. A fact is evaluated with the version in effect when it occurred, so an edit never changes an earned Reward or resets an allowance.
- **No floating point.** Amounts are integers in minor units. A calculation rounds once, half-up, and never converts a currency.
- **Order of effects.** A late refund does not reorder earlier rounded adjustments, and a refund before earning gives the same net amount as a refund after it.

## Participant lock order

One `participant` table holds every party, so a transaction can lock the participant of its fact and a code owner in the same table. These rules keep that free of deadlocks. [`participants.ts`](src/participants.ts) has one function for each lock.

| Rule | Lock                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1   | Create first. `ensureParticipants` takes the external-ID locks of its references in binary `(kind, externalId)` order, then inserts the unknown participants in that order, before the transaction takes any other row lock. A rekey takes the locks of the old and the new ID. No transaction that holds the Project row `FOR UPDATE` creates a participant.                                                                                |
| R2   | One strong participant lock, taken before any other participant lock. The party lock (`lockParty`, `FOR NO KEY UPDATE`) on the participant of the fact: intake, identification, paid history, a rekey, and the attribution pass. Its read form (`FOR SHARE`): reward evaluation. The Program write lock (`lockProgramParticipant`, `FOR UPDATE`) on an enrollee or a code owner: enrollment start and end, code creation, and link creation. |
| R3   | Then the code owners (`lockCodeOwners`, `FOR KEY SHARE`, binary ID order, one statement): the candidate touches of an attribution pass, the code of an arrival, the code on an Event at intake, and the referrer of the decision in reward evaluation.                                                                                                                                                                                       |
| R4   | Then the other locks in a fixed order: the Project row, Subscription, Purchase, allowance, advisory, and Reward rows. Earning takes the custom unit row and the cap row of the rule and beneficiary after the allowance; a void takes its Reward row, then that cap row.                                                                                                                                                                     |
| R5   | Handles. The handoff exchange takes no participant lock: it locks the click touch row, then the handle that it changes. An identification locks the handle (after R1 and R2 when it names a participant); a reference is its last lock. No transaction locks a touch row after a handle row.                                                                                                                                                 |

The locks keep these guarantees: the facts and passes of one participant run one after the other; paid history cannot commit while earning reads it; and an enrollment cannot start or end between a binding, an arrival, or a reward evaluation and its enrollment check. PostgreSQL can still end a transaction to break a deadlock; `runTransaction` then runs the whole work again.

## Pending items and wakes

A pending Event, Subscription fact, or Purchase adjustment always has a `processingReason` (the lists are in `@refref/types`). A pending conversion is not an unattributed outcome.

| Reason                                                                                                                        | The wait ends when                                       |
| ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `awaiting_attribution`, `reward_evaluation_pending`, `adjustment_evaluation_pending`                                          | The next pass runs.                                      |
| `fact_in_future`, `adjustment_in_future`                                                                                      | The fact occurs.                                         |
| `subscription_origin_unresolved`                                                                                              | The origin of the Subscription resolves.                 |
| `historical_attribution_pending`, `paid_history_incomplete`, `paid_history_requires_reconciliation`, `paid_anchor_unresolved` | The participant gets new paid history or a new decision. |
| `purchase_not_found`                                                                                                          | The Purchase is accepted.                                |
| `restoration_debit_pending`                                                                                                   | Its debit completes.                                     |
| `adjustment_requires_reconciliation`                                                                                          | Never automatically.                                     |
| `processing_error`                                                                                                            | A retry succeeds.                                        |

`retryAt` is the backoff: after an attempt that had n earlier attempts, the next attempt is 2^n seconds later, up to one hour. A wake makes a waiting item due at once: a new decision, Subscription origin, or paid-history proof wakes the pending items of its participant, and a new Purchase wakes the adjustments that wait for it.

## Demo configuration

`seedDemoData` ([`seed.ts`](src/seed.ts)) writes configuration only: a Live and a Sandbox Project, a Live API key, and an active referral Program that pays its referrer 20% of each sale, in the Workspace that `workspaceId` names, or in a new demo Workspace without it. Facts enter through the API. The seed is repeatable and never overwrites existing credentials. `pnpm demo:setup` (`apps/core/scripts/demo-setup.ts`) runs it for the Workspace of the demo Console user; the root README describes the demo.

## Tests

```bash
pnpm -F @refref/referral type:check
pnpm -F @refref/referral lint
pnpm -F @refref/referral test:run   # unit tests, no database
```

The database tests in `test/` run the services on PostgreSQL 16 or later, with the migrations of `@refref/coredb`. They need a disposable local server and a database that exists; the harness creates its own databases beside it and drops them afterwards. See the test section of the [`@refref/coredb` README](../coredb/README.md) for the requirements of the server.

```bash
export TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/refref_test
pnpm -F @refref/referral test:db
```
