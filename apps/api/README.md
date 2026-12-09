# RefRef product API

The Fastify server of the `/v1` API. The backend of a Project sends its facts here (signups, purchases, refunds, Subscription facts), manages Programs and Rewards, and receives webhooks. The Referral Widget and the landing script also call it from the browser.

[`openapi.yaml`](openapi.yaml) describes every route, request, response, and webhook event. The server also serves it at `GET /openapi`. [`api.http`](api.http) has example requests.

## Authentication

| Caller             | Credential                                                                                                                                                                                                                            |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A backend          | `X-Api-Key`: a Workspace API key, created in the Console. A key belongs to the `sandbox` or the `live` environment, has permissions, and can be limited to some Projects.                                                             |
| The Widget         | `Authorization: Bearer <JWT>`: a token that the backend of the Project signs with the Project client secret (HS256, `typ` `refref-widget+jwt`, `aud` `refref-widget`, scope `widget:read`). It names the Program and the participant. |
| The landing script | The handoff token of a referral click, in the body of `POST /v1/capture`.                                                                                                                                                             |

The API verifies an API key with the Better Auth configuration of core (`@refref/auth`), so it reads the same auth variables as core. It mounts no Better Auth handler.

## Routes

- **Capture and identity:** `POST /v1/capture` exchanges the handoff of a click for the handle of the browser. `POST /v1/identify` says to which participant a handle belongs.
- **Facts:** `POST /v1/track/events` (`signup`, `purchase`, and `custom_*` Events), `POST /v1/purchase-adjustments` (refunds), `POST /v1/subscriptions/facts`, `POST /v1/evidence/paid-history`.
- **Participants:** `PUT /v1/participants`, `GET /v1/participants`, `GET /v1/participants/{id}`, `POST /v1/participants/rekey`.
- **Programs and rules:** `/v1/projects`, `/v1/programs` (with `readiness`, `publish`, `pause`, `resume`, `end`, `summary`, `delivery-settings`), `/v1/program-templates`, `/v1/benefit-rules`, `/v1/reward-rules`, `/v1/custom-units`, `/v1/attribution/policies`, `/v1/qualifying-event-types`.
- **Referrers and referrals:** `/v1/enrollments`, `/v1/referral-codes`, `/v1/referral-links`, `/v1/referrers`, `/v1/referrals`.
- **Rewards:** `/v1/rewards` (with `fulfillment`, `revocation`, `void`), `/v1/reward-evaluations`, `/v1/reward-adjustments`, `/v1/events`, `/v1/purchases`.
- **Webhooks:** `/v1/webhook-endpoints`, `/v1/webhook-events`, `/v1/webhook-deliveries`.
- **Widget:** `POST /v1/widget/init`, `GET /v1/widget/referrals`, `GET /v1/widget/rewards`.
- **Other:** `GET /` and `GET /health` (health), `GET /openapi`.

Each route is a thin adapter over a shared service of `@refref/referral`. The management routes come from the operation catalog of that package (`src/routes/v1/catalog.ts`); the intake routes are in `src/routes/v1/referral-intake.ts`.

A trusted call names a participant by the tenant's `{ kind, externalId }`, and resolves it or creates it. A key reaches only the Projects of its Workspace and its environment.

### Errors

Every error body is `{ error: { code, message, details?, requestId } }`. Each code has one HTTP status (`apiErrorStatus` of `@refref/api-contracts`). A request that fails its schema gets `VALIDATION_ERROR` with `details`.

### Request limits

The limits count in PostgreSQL, so all instances share them. Each window is one minute: 1,200 requests of an API key, 60 requests of the participant of a Widget token, 10,000 Widget requests of a Project, and 60 requests of a client IP without a credential (`POST /v1/capture`). The next request gets 429 `RATE_LIMIT_EXCEEDED` with `Retry-After`.

CORS reflects every origin and allows no credentials, because browsers call the Widget routes and `POST /v1/capture` from the pages of each Project.

## Environment

`src/env.ts` parses the environment once at startup: the variables of the API and the auth variables of `authEnvSchema` in `@refref/auth`. A missing or invalid variable stops the start with a message that names each bad variable and shows no value. See `.env.example`.

| Variable                        | Default                 | Meaning                                                                                                                                                                                                                    |
| ------------------------------- | ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `DATABASE_URL`                  | (required)              | A `postgres://` or `postgresql://` URL of a migrated database                                                                                                                                                              |
| `PORT`, `HOST`                  | `3001`, `0.0.0.0`       | The port and the host of the server                                                                                                                                                                                        |
| `LOG_LEVEL`                     | `info`                  | A pino level, or `silent`                                                                                                                                                                                                  |
| `NODE_ENV`                      | `development`           | `development`, `test`, or `production`                                                                                                                                                                                     |
| `REFERRAL_HOST_URL`             | `http://localhost:3002` | The redirect service: the origin of the share links of the Widget                                                                                                                                                          |
| `TRUST_PROXY`                   | `false`                 | `true` behind a reverse proxy: the client IP comes from the forwarding headers                                                                                                                                             |
| `WEBHOOK_ALLOW_PRIVATE_TARGETS` | `false`                 | Lets a webhook endpoint use an http URL or a private address; production refuses `true`                                                                                                                                    |
| The auth variables of core      |                         | `CORE_URL`, `APP_URL`, `AUTH_APP_URL`, `TRUSTED_ORIGINS`, `AUTH_COOKIE_SAME_SITE`, `BETTER_AUTH_SECRET`, `ENABLE_PASSWORD_AUTH`, `ENABLED_SOCIAL_AUTH`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`: use the values of core |

The API writes JSON log lines to stdout with the Fastify (pino) logger. A request line has the path without its query string.

## Run and test

Migrate the database first: `DATABASE_URL=... pnpm -F @refref/coredb db:migrate`.

```sh
cp .env.example .env
pnpm -F @refref/api dev          # http://localhost:3001
pnpm -F @refref/api build && pnpm -F @refref/api start

pnpm -F @refref/api type:check
pnpm -F @refref/api lint
pnpm -F @refref/api test:run
TEST_DATABASE_URL=postgres://postgres:postgres@localhost:5433/refref_test pnpm -F @refref/api test:db
```

`test:run` runs the unit tests on a mock database, with the OpenAPI contract test: it compares `openapi.yaml` with the registered routes, the Zod contracts, and real responses. `test:db` runs the request limits and the Widget token checks on PostgreSQL.

### The OpenAPI document

`openapi.yaml` is partly generated. `pnpm -F @refref/api openapi:generate` writes the schema components, the paths of the catalog routes, and the `webhooks` section from the contracts (`scripts/`), then formats the file. The other paths are hand-written. Run it after a change of a contract or of the operation catalog; the contract test fails when the file and the code differ.
