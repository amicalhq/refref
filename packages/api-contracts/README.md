# @refref/api-contracts

The HTTP contracts of the RefRef APIs: the one error envelope, the Console API `/apps/v1` of core, and the product API `/v1` of `apps/api`. The servers, the `@refref/referral` services, and the clients import the same Zod schemas, so a request and its response have one definition.

## Exports

| Export      | Contents                                                                                                                                                                                                  |
| ----------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.`         | The shared error envelope: `apiErrorSchema`, `apiErrorStatus` (the one code-to-status record), `apiErrorCodeSchema`, `apiBaseErrorCodes`, `namespaceErrorSchema`, and `apiErrorDetails`.                  |
| `./apps/v1` | `appsV1Prefix`, the `/apps/v1` error codes and body, `consoleContracts` (the request and response schema of each Console operation), `consoleRoutes` (its method and path), `fillPath`, and `pathParams`. |
| `./v1`      | The `/v1` error codes and body, and the contracts of intake, identity, participants, enrollments, referrals, Rewards and their delivery, custom units, webhooks, and the Widget.                          |

## Conventions

- Each error is `{ error: { code, message, details?, requestId? } }`. Each namespace narrows `code` to its own closed set.
- A request refuses a field that it does not name. A response drops one.
- JSON has no bigint and no date. A Console contract sends a bigint as a decimal string and a date as an ISO 8601 UTC string; `z.encode` gives the wire form and `z.decode` the value.
- A `/v1` request names a participant by the tenant's `participant: { kind, externalId }`.
- Every Console route starts with `/workspaces/:workspaceId`, and a Project route goes on with `/projects/:projectId`. Each other path parameter is a field of the request.

## Development

```bash
pnpm -F @refref/api-contracts type:check
pnpm -F @refref/api-contracts test:run
pnpm -F @refref/api-contracts lint
pnpm -F @refref/api-contracts build
```
