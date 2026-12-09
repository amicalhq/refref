# ACME demo store

ACME is a small Next.js store that shows a RefRef integration from the Project side. It sends its facts to a local RefRef through the `/v1` API: referral capture with the landing script, signup with identification, purchases, subscription renewals, and paid history. It shows the Referral Widget on its dashboard and grants bonus storage from a RefRef webhook. Users, sessions, and the demo billing ledger live in the memory of one server process; ACME is not a real store.

## Run it

The Docker stack of the [root README](../../README.md#quick-start-with-docker) runs ACME with the demo setup, without further steps. To run it with pnpm:

1. Start RefRef locally ([local development](../../README.md#local-development-with-pnpm)): the API (`http://localhost:3001`), the referral redirect service (`http://localhost:3002`), core with the referral worker (`http://localhost:3004`), and the Assets server (`http://localhost:3005`).
2. Run `pnpm demo:setup`. It creates the ACME Project, a referral Program with published reward terms, a Workspace API key, and the Project client secret. To use your own Project instead, create these in the Console: Projects, then "Create Project"; Programs, then "New program"; the API key and the client secret are on the Developers page.
3. Copy `.env.example` to `.env.local`. It holds the values of the demo setup; change them for your own Project:

   | Variable                        | Value                                                              |
   | ------------------------------- | ------------------------------------------------------------------ |
   | `REFREF_PROJECT_ID`             | The Project ID                                                     |
   | `REFREF_PROGRAM_ID`             | The referral Program ID                                            |
   | `REFREF_API_KEY`                | The Workspace API key (server only)                                |
   | `REFREF_CLIENT_SECRET`          | The Project client secret; it signs only the Widget JWT            |
   | `REFREF_WEBHOOK_SECRET`         | Optional: the secret of a webhook endpoint for `/refref/webhook`   |
   | `REFREF_API_URL`                | The API for server calls, default `http://localhost:3001`          |
   | `NEXT_PUBLIC_REFREF_API_URL`    | The API for the browser, default `http://localhost:3001`           |
   | `NEXT_PUBLIC_REFREF_ASSETS_URL` | The Assets server for the browser, default `http://localhost:3005` |

4. Run `pnpm -F @refref/acme dev` and open `http://localhost:3003`.

To see a referral: sign up as a first user, copy the sharing link from the Widget on the dashboard, open it in a private window, sign up as a second user, and buy a plan. The Console then shows the referral and the Rewards of the Program's rules. `node scripts/demo-check.mjs` (in the repository root) does the same steps against the running services.

## What ACME sends

ACME names each user as an individual participant `{ kind: "individual", externalId: <user ID> }`, and the user is also the actor of its own facts. A Project whose participants are groups, such as accounts or workspaces, sends `kind: "group"` and its own group ID, with the user as the actor. RefRef stores no name or email for the participant.

- **Capture.** The layout loads the landing script (`/scripts/attribution.js` of the Assets server) with `data-api-url` set to `NEXT_PUBLIC_REFREF_API_URL`. The script exchanges a referral handoff with the API and keeps the browser's handle in the `refref_handle` cookie. ACME hosts no capture route. The signup form waits for capture to finish, at most 3 seconds, so the signup request carries the cookie; a failed capture does not stop the signup.
- **Signup** (`POST /api/signup`). ACME enrolls the participant in the Program (`POST /v1/enrollments`) and creates its sharing code (`POST /v1/referral-codes`), then sends the signup (`POST /v1/track/events`). Account creation is the identity moment: when the request has the `refref_handle` cookie, the signup carries `identify: { handle }`. Later facts carry no browser data. A retry sends the first payload, so it converges.
- **Widget** (`GET /api/refref/token`). ACME signs a 15-minute Widget JWT with the client secret: `sub` is the user ID, `participantKind` is `individual`, `programId` is the Program, the audience is `refref-widget`, and `scope` is `widget:read`.
- **Purchase** (`POST /api/purchase`, `{ planId, requestId }`). The amounts come from the server's catalog: USD 9.99, 29.99, or 99.99. The first invoice of a plan starts a subscription (`POST /v1/subscriptions/facts`); later invoices of the same plan renew it, and RefRef keeps its origin. Each invoice is a `purchase` event, followed by one complete paid-history proof (`POST /v1/evidence/paid-history`) from the demo ledger: its coverage starts at the user's creation time and lists every invoice of the user since then.
- **Webhook** (`POST /refref/webhook`). Create a webhook endpoint for this URL in the Console and set its secret as `REFREF_WEBHOOK_SECRET`. The route verifies the Standard Webhooks signature on the raw body, with five minutes of tolerance. A `reward.earned` custom Reward of the `storage_mb` unit for an ACME user grants its quantity as bonus storage, once per Reward ID, and answers 204, which RefRef records as the fulfillment. Another `reward.earned` gets 202, so RefRef records no fulfillment; an unknown user gets 404, so RefRef retries. A `reward.voided` of a granted Reward calls `POST /v1/rewards/{id}/revocation` and then takes the storage back. The dashboard shows the bonus storage.

## Checks

```bash
pnpm -F @refref/acme type:check
pnpm -F @refref/acme lint
pnpm -F @refref/acme test:run
pnpm -F @refref/acme build
```

Next.js uses `experimental.useTypeScriptCli: false` because this workspace aliases the `typescript` package to TypeScript 6, which has no `typescript/bin/tsc`.
