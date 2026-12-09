# @refref/utils

The Fastify plugins that the RefRef servers share.

## Entry points

- `coredbPlugin` attaches an existing database of `@refref/coredb` to Fastify and its requests. The application owns the connection and closes it at shutdown.
- `errorsPlugin` installs the error and not-found handlers that send the one error body of the RefRef APIs, `{ error: { code, message, details?, requestId? } }`. `sendV1Error` and `sendAppsV1Error` send the same body from a route, each with the codes of its namespace. `sendV1ReferralError` and `sendAppsV1ReferralError` send a `ReferralError` of `@refref/referral`.
- `errorServerOptions` are the Fastify server options for the errors that never reach the error handler (a malformed URL, a header section that is too large), and the request id `req_<id>`.
- `registerRequestLimits(fastify, db, limitOf)` limits each route of a scope with a fixed-window count in the `request_limit` table, so every instance shares the counts. A request over the limit gets 429 `RATE_LIMIT_EXCEEDED` with `Retry-After`. `clientAddressKey(ip)` gives the client part of a limit key: the /64 of an IPv6 address, or an IPv4 address as it is.

```ts
import Fastify from "fastify";
import { createDb } from "@refref/coredb";
import {
  coredbPlugin,
  errorServerOptions,
  errorsPlugin,
  sendV1Error,
} from "@refref/utils";

const db = createDb(process.env.DATABASE_URL!);
const app = Fastify({ ...errorServerOptions });
await app.register(errorsPlugin);
await app.register(coredbPlugin, { db });
app.addHook("onClose", () => db.$client.end({ timeout: 5 }));
app.get("/items/:id", (_request, reply) =>
  sendV1Error(reply, "NOT_FOUND", "Item not found"),
);
```

## Error handling

The error handler sends 400 `VALIDATION_ERROR` for a request that its route schema refuses, 429 `RATE_LIMIT_EXCEEDED` for a rate-limit error, `INVALID_REQUEST` with its own status for another Fastify 4xx error, and 500 `INTERNAL_SERVER_ERROR` for every other error. The body never shows an internal message. The logged copy of a database error leaves out the SQL text and its parameters, because they can hold personal data.

## Development

```bash
pnpm -F @refref/utils type:check
pnpm -F @refref/utils lint
```
