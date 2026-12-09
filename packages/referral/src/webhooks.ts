import { createHmac, randomBytes } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP, type LookupFunction } from "node:net";
import { schema, type DBType } from "@refref/coredb";
import {
  createWebhookEndpointSchema,
  deleteWebhookEndpointSchema,
  listWebhookEndpointsSchema,
  webhookEventExample,
  type PublicWebhookEndpoint,
} from "@refref/api-contracts/v1";
import {
  consoleContracts,
  updateWebhookEndpointSchema,
} from "@refref/api-contracts/apps/v1";
import {
  currentWebhookApiVersion,
  referralIdentifierSchema,
  webhookDeliveryStates,
} from "@refref/types";
import {
  and,
  asc,
  desc,
  eq,
  getTableColumns,
  inArray,
  lte,
  sql,
} from "drizzle-orm";
import { Effect } from "effect";
import { z } from "zod";
import { fulfillOnDelivery } from "./delivery.js";
import { isPrivateAddress } from "./private-address.js";
import { eventEnvelope } from "./webhook-events.js";
import {
  fail,
  operation,
  principalRef,
  type Principal,
  type Transaction,
} from "./service.js";

/** About 72 hours of attempts: 30 s doubling to one hour, then hourly. */
const maxDeliveryAttempts = 80;
/** A claimed delivery is due again after this lease if its sender stops. */
const deliveryLeaseSeconds = 120;
/** An old secret keeps signing for this long after a rotation. */
const previousSecretTtlSeconds = 24 * 3_600;
/** The most deliveries that one pass sends at the same time. */
const sendConcurrency = 8;

/** The wait after the attempt that had `attemptCount` earlier attempts. */
const deliveryBackoffSeconds = (attemptCount: number) =>
  Math.min(3_600, 30 * 2 ** Math.min(attemptCount, 7));

/**
 * A 202 to `reward.earned` acknowledges a Reward that the receiver does not
 * grant: it records no fulfillment.
 */
const acknowledgedOnly = 202;

/** The result of one delivery attempt. */
type DeliveryResult = {
  ok: boolean;
  statusCode: number | null;
  error: string | null;
  attemptedAt: Date;
  durationMs: number;
};

/**
 * How the sender reaches endpoints. `allowPrivateTargets` lets local
 * development and tests send to `http` and to private addresses; otherwise
 * the sender refuses both (SSRF guard).
 */
export interface WebhookTransport {
  allowPrivateTargets: boolean;
  timeoutMs?: number;
  /** Resolves a host name; the sender checks every address and connects only to them. */
  resolve?: (host: string) => Promise<string[]>;
  /** Sends one POST to `url`, connected to one of the checked `addresses`; tests replace it. */
  send?: (request: {
    url: URL;
    addresses: string[];
    headers: Record<string, string>;
    body: string;
    timeoutMs: number;
  }) => Promise<number>;
}
type WebhookRequest = Parameters<NonNullable<WebhookTransport["send"]>>[0];

const defaultResolve = async (host: string) =>
  (await lookup(host, { all: true, verbatim: true })).map(
    (entry) => entry.address,
  );

/**
 * Sends with node:http(s), connected to the checked address: the request
 * resolves nothing again, so a DNS answer that changes after the check
 * (rebinding) cannot reach another host. TLS still verifies the host name.
 * It follows no redirect and drains the response.
 */
function defaultSend({
  url,
  addresses,
  headers,
  body,
  timeoutMs,
}: WebhookRequest) {
  const entries = addresses.map((address) => ({
    address,
    family: isIP(address),
  }));
  // Node asks for all addresses when it tries each family in turn.
  const pinned: LookupFunction = (_host, options, callback) => {
    const [first] = entries;
    if (options.all) callback(null, entries);
    else if (first) callback(null, first.address, first.family);
    else callback(new Error("No address"), "", 0);
  };
  return new Promise<number>((resolve, reject) => {
    const request = (url.protocol === "https:" ? httpsRequest : httpRequest)(
      url,
      {
        method: "POST",
        lookup: pinned,
        headers: { ...headers, "content-length": Buffer.byteLength(body) },
        signal: AbortSignal.timeout(timeoutMs),
      },
      (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
      },
    );
    request.on("error", reject);
    request.end(body);
  });
}

/** Rejects after `ms`, so a slow DNS answer cannot hold a pass. */
const within = <A>(promise: Promise<A>, ms: number) =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("timeout")), ms).unref(),
    ),
  ]);

const secretPrefix = "whsec_";

/**
 * The Standard Webhooks headers of one request:
 * `webhook-signature` has one `v1,<base64 HMAC-SHA256>` of
 * `<id>.<timestamp>.<body>` for each secret, separated by spaces. The key of
 * a `whsec_` secret is the base64 text after the prefix.
 */
function signWebhook(id: string, body: string, secrets: string[], at: Date) {
  const timestamp = Math.floor(at.getTime() / 1000).toString();
  const signatures = secrets.map((secret) => {
    const key = Buffer.from(secret.slice(secretPrefix.length), "base64");
    const mac = createHmac("sha256", key).update(`${id}.${timestamp}.${body}`);
    return `v1,${mac.digest("base64")}`;
  });
  return {
    "webhook-id": id,
    "webhook-timestamp": timestamp,
    "webhook-signature": signatures.join(" "),
  };
}

/**
 * POSTs one signed body and times it. It refuses `http` and private
 * addresses unless the transport allows them, and it connects to the address
 * that it checked.
 */
async function postWebhook(
  transport: WebhookTransport,
  url: string,
  secrets: string[],
  eventId: string,
  body: string,
): Promise<DeliveryResult> {
  const attemptedAt = new Date();
  const result = await post(
    transport,
    url,
    secrets,
    eventId,
    body,
    attemptedAt,
  );
  return {
    ...result,
    attemptedAt,
    durationMs: Date.now() - attemptedAt.getTime(),
  };
}

async function post(
  transport: WebhookTransport,
  url: string,
  secrets: string[],
  eventId: string,
  body: string,
  at: Date,
) {
  const timeoutMs = transport.timeoutMs ?? 10_000;
  const failed = (error: string) => ({ ok: false, statusCode: null, error });
  let target: URL;
  try {
    target = new URL(url);
  } catch {
    return failed("The URL is not valid.");
  }
  if (target.protocol !== "https:" && target.protocol !== "http:")
    return failed("The URL must use HTTPS.");
  if (!transport.allowPrivateTargets && target.protocol !== "https:")
    return failed("The URL must use HTTPS.");
  const host = target.hostname.replace(/^\[|\]$/g, "");
  let addresses: string[];
  try {
    addresses = isIP(host)
      ? [host]
      : await within((transport.resolve ?? defaultResolve)(host), timeoutMs);
  } catch {
    return failed("The host does not resolve.");
  }
  if (addresses.length === 0) return failed("The host does not resolve.");
  if (!transport.allowPrivateTargets && addresses.some(isPrivateAddress))
    return failed("The host resolves to a private address.");
  try {
    const statusCode = await (transport.send ?? defaultSend)({
      url: target,
      addresses,
      headers: {
        "content-type": "application/json",
        "user-agent": "RefRef-Webhooks/1",
        ...signWebhook(eventId, body, secrets, at),
      },
      body,
      timeoutMs,
    });
    const ok = statusCode >= 200 && statusCode < 300;
    return {
      ok,
      statusCode,
      error: ok ? null : `The endpoint answered ${statusCode}.`,
    };
  } catch (error) {
    // node:http aborts with an AbortError whose cause is the TimeoutError.
    const timedOut =
      error instanceof Error &&
      [error.name, (error.cause as Error | undefined)?.name].includes(
        "TimeoutError",
      );
    return failed(
      timedOut ? "The endpoint did not answer in time." : "The request failed.",
    );
  }
}

type Endpoint = typeof schema.webhookEndpoint.$inferSelect;
/** The secrets that sign a delivery: the current one, and an unexpired old one. */
const signingSecrets = (endpoint: Endpoint, now: Date) =>
  endpoint.previousSecret &&
  endpoint.previousSecretExpiresAt &&
  endpoint.previousSecretExpiresAt > now
    ? [endpoint.secret, endpoint.previousSecret]
    : [endpoint.secret];

const newSecret = () => `${secretPrefix}${randomBytes(32).toString("base64")}`;

/** An endpoint without its secrets, as the Console lists it. */
const publicEndpoint = ({
  secret: _secret,
  previousSecret: _previous,
  previousSecretExpiresAt: _expires,
  createdBy: _createdBy,
  ...endpoint
}: Endpoint) => endpoint;

const projectScope = { projectId: referralIdentifierSchema };
const listEndpointsSchema =
  consoleContracts["webhooks.getAll"].request.safeExtend(projectScope);
const byEndpointSchema =
  consoleContracts["webhooks.remove"].request.safeExtend(projectScope);
// The decoded offset: the Console contract decodes the query string first.
const deliveriesSchema = consoleContracts["webhooks.deliveries"].request
  .omit({ offset: true })
  .safeExtend({ ...projectScope, offset: z.int().min(0).default(0) });
const resendSchema =
  consoleContracts["webhooks.resend"].request.safeExtend(projectScope);
const attemptsSchema =
  consoleContracts["webhooks.attempts"].request.safeExtend(projectScope);
const sendTestSchema =
  consoleContracts["webhooks.sendTest"].request.safeExtend(projectScope);

/** The HTTP endpoint `id` of the Project, or `not_found`. */
const ofEndpoint = (projectId: string, id: string) =>
  and(
    eq(schema.webhookEndpoint.projectId, projectId),
    eq(schema.webhookEndpoint.id, id),
  );

/** The Project's endpoints, oldest first. */
const projectEndpoints = async (tx: Transaction, projectId: string) =>
  await tx
    .select()
    .from(schema.webhookEndpoint)
    .where(eq(schema.webhookEndpoint.projectId, projectId))
    .orderBy(
      asc(schema.webhookEndpoint.createdAt),
      asc(schema.webhookEndpoint.id),
    );

/** `webhooks.getAll`: the Project's endpoints, oldest first. */
export function listWebhookEndpoints(principal: Principal, input: unknown) {
  return operation(listEndpointsSchema, principal, input, async (tx, body) =>
    (await projectEndpoints(tx, body.projectId)).map(publicEndpoint),
  );
}

/**
 * Refuses, at creation and update, a URL that the sender would refuse:
 * `http`, a private or loopback IP address, or a `localhost` name, unless
 * the transport allows private targets. The sender checks the resolved
 * addresses again at each delivery.
 */
function checkEndpointUrl(url: string, transport: WebhookTransport) {
  if (transport.allowPrivateTargets) return;
  const target = new URL(url);
  const host = target.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (target.protocol !== "https:")
    fail("invalid", "A webhook URL must use HTTPS.");
  if (
    (isIP(host) !== 0 && isPrivateAddress(host)) ||
    host === "localhost" ||
    host.endsWith(".localhost")
  )
    fail("invalid", "A webhook URL must reach a public address.");
}

/**
 * A new endpoint with a new secret. It keeps the current `apiVersion`.
 *
 */
async function insertEndpoint(
  tx: Transaction,
  principal: Principal,
  body: z.output<typeof createWebhookEndpointSchema>,
  transport: WebhookTransport,
) {
  checkEndpointUrl(body.url, transport);
  const [created] = await tx
    .insert(schema.webhookEndpoint)
    .values({
      projectId: body.projectId,
      url: body.url,
      description: body.description ?? null,
      eventTypes: [...new Set(body.eventTypes)],
      apiVersion: currentWebhookApiVersion,
      fulfillmentMode: body.fulfillmentMode,
      secret: newSecret(),
      createdBy: principalRef(principal),
    })
    .returning();
  if (!created) throw new Error("Webhook endpoint insert returned no row.");
  return created;
}

/** `webhooks.create`: the secret shows only in this answer. */
export function createWebhookEndpoint(
  principal: Principal,
  input: unknown,
  transport: WebhookTransport,
) {
  return operation(
    createWebhookEndpointSchema,
    principal,
    input,
    async (tx, body) => {
      const created = await insertEndpoint(tx, principal, body, transport);
      return { ...publicEndpoint(created), secret: created.secret };
    },
  );
}

/** `webhooks.update`. Existing deliveries keep their state. */
export function updateWebhookEndpoint(
  principal: Principal,
  input: unknown,
  transport: WebhookTransport,
) {
  return operation(
    updateWebhookEndpointSchema,
    principal,
    input,
    async (tx, body) => {
      if (body.url !== undefined) checkEndpointUrl(body.url, transport);
      const [updated] = await tx
        .update(schema.webhookEndpoint)
        .set({
          ...(body.url !== undefined && { url: body.url }),
          ...(body.description !== undefined && {
            description: body.description,
          }),
          ...(body.eventTypes !== undefined && {
            eventTypes: [...new Set(body.eventTypes)],
          }),
          ...(body.fulfillmentMode !== undefined && {
            fulfillmentMode: body.fulfillmentMode,
          }),
          ...(body.enabled !== undefined && { enabled: body.enabled }),
          updatedAt: sql`now()`,
        })
        .where(ofEndpoint(body.projectId, body.endpointId))
        .returning();
      if (!updated) fail("not_found", "Webhook endpoint not found.");
      return publicEndpoint(updated);
    },
  );
}

/** Deletes an endpoint and its deliveries; events stay. */
async function deleteEndpoint(
  tx: Transaction,
  body: { projectId: string; endpointId: string },
) {
  const [removed] = await tx
    .delete(schema.webhookEndpoint)
    .where(ofEndpoint(body.projectId, body.endpointId))
    .returning({ id: schema.webhookEndpoint.id });
  if (!removed) fail("not_found", "Webhook endpoint not found.");
  return removed;
}

/** `webhooks.remove`: the endpoint and its deliveries go; events stay. */
export function removeWebhookEndpoint(principal: Principal, input: unknown) {
  return operation(byEndpointSchema, principal, input, deleteEndpoint);
}

/** An endpoint as `/v1` gives it. */
const v1Endpoint = (endpoint: Endpoint): PublicWebhookEndpoint => ({
  id: endpoint.id,
  projectId: endpoint.projectId,
  url: endpoint.url,
  description: endpoint.description,
  eventTypes: endpoint.eventTypes,
  apiVersion: endpoint.apiVersion,
  fulfillmentMode: endpoint.fulfillmentMode,
  enabled: endpoint.enabled,
  createdAt: endpoint.createdAt.toISOString(),
});

/**
 * `POST /v1/webhook-endpoints`: an automation app subscribes
 * with a Workspace API key. The secret shows only in this answer.
 */
export function subscribeWebhookEndpoint(
  principal: Principal,
  input: unknown,
  transport: WebhookTransport,
) {
  return operation(
    createWebhookEndpointSchema,
    principal,
    input,
    async (tx, body) => {
      const created = await insertEndpoint(tx, principal, body, transport);
      return { endpoint: v1Endpoint(created), secret: created.secret };
    },
  );
}

/** `GET /v1/webhook-endpoints`: the Project's endpoints, oldest first. */
export function listPublicWebhookEndpoints(
  principal: Principal,
  input: unknown,
) {
  return operation(
    listWebhookEndpointsSchema,
    principal,
    input,
    async (tx, body) => ({
      endpoints: (await projectEndpoints(tx, body.projectId)).map(v1Endpoint),
    }),
  );
}

/** `DELETE /v1/webhook-endpoints/{endpointId}`: the app unsubscribes. */
export function unsubscribeWebhookEndpoint(
  principal: Principal,
  input: unknown,
) {
  return operation(
    deleteWebhookEndpointSchema,
    principal,
    input,
    deleteEndpoint,
  );
}

/** `webhooks.rotateSecret`: the old secret also signs for 24 hours. */
export function rotateWebhookSecret(principal: Principal, input: unknown) {
  return operation(byEndpointSchema, principal, input, async (tx, body) => {
    // SET reads the old row, so the old secret moves to previous_secret.
    const [updated] = await tx
      .update(schema.webhookEndpoint)
      .set({
        secret: newSecret(),
        previousSecret: sql`${schema.webhookEndpoint.secret}`,
        previousSecretExpiresAt: sql`now() + make_interval(secs => ${previousSecretTtlSeconds})`,
        updatedAt: sql`now()`,
      })
      .where(ofEndpoint(body.projectId, body.endpointId))
      .returning();
    if (!updated) fail("not_found", "Webhook endpoint not found.");
    const endpoint = updated;
    return { ...publicEndpoint(endpoint), secret: endpoint.secret };
  });
}

/**
 * `webhooks.sendTest`: one signed sample event of the chosen type, sent at
 * once and not stored, so an operator can check the URL, the signature, and
 * the receiver's handling of the type. Its ID starts with `wev_test_`.
 */
export function sendWebhookTest(
  principal: Principal,
  input: unknown,
  transport: WebhookTransport,
) {
  // The request leaves after the transaction, so it holds no connection.
  return operation(sendTestSchema, principal, input, async (tx, body) => {
    const [found] = await tx
      .select({
        endpoint: schema.webhookEndpoint,
        environment: schema.project.environment,
      })
      .from(schema.webhookEndpoint)
      .innerJoin(
        schema.project,
        eq(schema.project.id, schema.webhookEndpoint.projectId),
      )
      .where(ofEndpoint(body.projectId, body.endpointId));
    if (!found) fail("not_found", "Webhook endpoint not found.");
    return {
      ...found,
      endpoint: found.endpoint,
      type: body.eventType,
    };
  }).pipe(
    Effect.flatMap(({ endpoint, environment, type }) =>
      Effect.promise(async () => {
        const event = eventEnvelope(
          {
            id: `wev_test_${randomBytes(12).toString("base64url")}`,
            type,
            createdAt: new Date(),
            projectId: endpoint.projectId,
            data: webhookEventExample(type, endpoint.projectId),
          },
          environment,
          endpoint.apiVersion,
        );
        const { ok, statusCode, error } = await postWebhook(
          transport,
          endpoint.url,
          signingSecrets(endpoint, new Date()),
          event.id,
          JSON.stringify(event),
        );
        return { ok, statusCode, error };
      }),
    ),
  );
}

/** A delivery with its event type and subject, as the Console lists it. */
async function deliveries(
  tx: Transaction,
  projectId: string,
  filter: {
    endpointId?: string;
    state?: (typeof webhookDeliveryStates)[number];
    deliveryId?: string;
  },
  page = { limit: 50, offset: 0 },
) {
  const delivery = schema.webhookDelivery;
  return tx
    .select({
      ...getTableColumns(delivery),
      eventType: schema.webhookEvent.type,
      subjectId: schema.webhookEvent.subjectId,
    })
    .from(delivery)
    .innerJoin(
      schema.webhookEvent,
      and(
        eq(schema.webhookEvent.projectId, delivery.projectId),
        eq(schema.webhookEvent.id, delivery.eventId),
      ),
    )
    .where(
      and(
        eq(delivery.projectId, projectId),
        filter.endpointId
          ? eq(delivery.endpointId, filter.endpointId)
          : undefined,
        filter.state ? eq(delivery.state, filter.state) : undefined,
        filter.deliveryId ? eq(delivery.id, filter.deliveryId) : undefined,
      ),
    )
    .orderBy(desc(delivery.createdAt), desc(delivery.id))
    .limit(page.limit)
    .offset(page.offset);
}

/** `webhooks.deliveries`: the 50 newest deliveries after `offset`. */
export function listWebhookDeliveries(principal: Principal, input: unknown) {
  return operation(deliveriesSchema, principal, input, (tx, body) =>
    deliveries(tx, body.projectId, body, { limit: 50, offset: body.offset }),
  );
}

/**
 * `webhooks.attempts`: the last 100 attempts of one delivery of the Project,
 * newest first; none for a delivery that the Project does not have.
 */
export function listWebhookAttempts(principal: Principal, input: unknown) {
  return operation(attemptsSchema, principal, input, (tx, body) => {
    const attempt = schema.webhookDeliveryAttempt;
    return tx
      .select({
        id: attempt.id,
        deliveryId: attempt.deliveryId,
        attemptedAt: attempt.attemptedAt,
        durationMs: attempt.durationMs,
        statusCode: attempt.statusCode,
        error: attempt.error,
      })
      .from(attempt)
      .where(
        and(
          eq(attempt.projectId, body.projectId),
          eq(attempt.deliveryId, body.deliveryId),
        ),
      )
      .orderBy(desc(attempt.attemptedAt), desc(attempt.id))
      .limit(100);
  });
}

/**
 * `webhooks.resend`: replays a delivery. It starts again with a new retry
 * window, and its earlier attempts stay in the log.
 */
export function resendWebhookDelivery(principal: Principal, input: unknown) {
  return operation(resendSchema, principal, input, async (tx, body) => {
    const [updated] = await tx
      .update(schema.webhookDelivery)
      .set({
        state: "pending",
        attemptCount: 0,
        nextAttemptAt: sql`now()`,
        updatedAt: sql`now()`,
      })
      .where(
        and(
          eq(schema.webhookDelivery.projectId, body.projectId),
          eq(schema.webhookDelivery.id, body.deliveryId),
        ),
      )
      .returning({ id: schema.webhookDelivery.id });
    if (!updated) fail("not_found", "Webhook delivery not found.");
    const [row] = await deliveries(tx, body.projectId, {
      deliveryId: body.deliveryId,
    });
    if (!row) throw new Error("A resent delivery disappeared.");
    return row;
  });
}

type Claim = {
  delivery: typeof schema.webhookDelivery.$inferSelect;
  endpoint: Endpoint;
  event: typeof schema.webhookEvent.$inferSelect;
  environment: (typeof schema.project.$inferSelect)["environment"];
};

/**
 * Claims due deliveries for one pass: each claim counts an
 * attempt and holds a lease, so a sender that stops leaves the delivery due
 * again after the lease, and two senders never send one attempt twice.
 */
async function claimDeliveries(db: DBType, limit: number): Promise<Claim[]> {
  return db.transaction(async (tx) => {
    const delivery = schema.webhookDelivery;
    const due = tx
      .select({ id: delivery.id })
      .from(delivery)
      .where(
        and(
          eq(delivery.state, "pending"),
          lte(delivery.nextAttemptAt, sql`now()`),
        ),
      )
      .orderBy(asc(delivery.nextAttemptAt))
      .limit(limit)
      .for("update", { skipLocked: true });
    const claimed = await tx
      .update(delivery)
      .set({
        attemptCount: sql`${delivery.attemptCount} + 1`,
        lastAttemptAt: sql`now()`,
        nextAttemptAt: sql`now() + make_interval(secs => ${deliveryLeaseSeconds})`,
        updatedAt: sql`now()`,
      })
      .where(inArray(delivery.id, due))
      .returning();
    if (claimed.length === 0) return [];
    const contexts = await tx
      .select({
        deliveryId: delivery.id,
        endpoint: schema.webhookEndpoint,
        event: schema.webhookEvent,
        environment: schema.project.environment,
      })
      .from(delivery)
      .innerJoin(
        schema.webhookEndpoint,
        and(
          eq(schema.webhookEndpoint.projectId, delivery.projectId),
          eq(schema.webhookEndpoint.id, delivery.endpointId),
        ),
      )
      .innerJoin(
        schema.webhookEvent,
        and(
          eq(schema.webhookEvent.projectId, delivery.projectId),
          eq(schema.webhookEvent.id, delivery.eventId),
        ),
      )
      .innerJoin(schema.project, eq(schema.project.id, delivery.projectId))
      .where(
        inArray(
          delivery.id,
          claimed.map((row) => row.id),
        ),
      );
    const byDelivery = new Map(contexts.map((row) => [row.deliveryId, row]));
    return claimed.flatMap((row) => {
      const context = byDelivery.get(row.id);
      return context
        ? [
            {
              delivery: row,
              endpoint: context.endpoint,
              event: context.event,
              environment: context.environment,
            },
          ]
        : [];
    });
  });
}

/**
 * Settles one attempt and logs it. For an HTTP delivery,
 * `reward.earned` on an `on_delivery` endpoint with any 2xx but 202 records
 * the Reward's fulfillment in the same transaction. Another
 * answer waits for the backoff, and the last attempt fails the delivery.
 */
async function settle(
  db: DBType,
  claim: Claim,
  result: DeliveryResult & { final?: boolean },
) {
  const { delivery, endpoint, event } = claim;
  // Only this claim's attempt settles: after a resend or an expired lease,
  // a newer attempt owns the row, and this result changes no state.
  const ownAttempt = and(
    eq(schema.webhookDelivery.id, delivery.id),
    eq(schema.webhookDelivery.state, "pending"),
    eq(schema.webhookDelivery.attemptCount, delivery.attemptCount),
  );
  await db.transaction(async (tx) => {
    // The log keeps a stale claim's attempt too. The lock keeps the delivery
    // while it takes the attempt; a removed endpoint took its deliveries.
    const [current] = await tx
      .select({ id: schema.webhookDelivery.id })
      .from(schema.webhookDelivery)
      .where(eq(schema.webhookDelivery.id, delivery.id))
      .for("key share");
    if (current)
      await tx.insert(schema.webhookDeliveryAttempt).values({
        projectId: delivery.projectId,
        deliveryId: delivery.id,
        attemptedAt: result.attemptedAt,
        durationMs: result.durationMs,
        statusCode: result.statusCode,
        error: result.error,
      });
    const done = {
      lastStatusCode: result.statusCode,
      lastError: result.error,
      updatedAt: sql`now()`,
    };
    if (result.ok) {
      await tx
        .update(schema.webhookDelivery)
        .set({ ...done, state: "succeeded" })
        .where(ownAttempt);
      // A grant holds also for a stale claim.
      if (
        event.type === "reward.earned" &&
        endpoint.fulfillmentMode === "on_delivery" &&
        result.statusCode !== acknowledgedOnly
      )
        await fulfillOnDelivery(
          tx,
          event.projectId,
          event.subjectId,
          delivery.id,
        );
      return;
    }
    const last = result.final || delivery.attemptCount >= maxDeliveryAttempts;
    await tx
      .update(schema.webhookDelivery)
      .set({
        ...done,
        state: last ? "failed" : "pending",
        nextAttemptAt: last
          ? sql`now()`
          : sql`now() + make_interval(secs => ${deliveryBackoffSeconds(delivery.attemptCount - 1)})`,
      })
      .where(ownAttempt);
  });
}

/** Sends the event of a claim to its endpoint, signed with the secrets of the endpoint. */
async function sendClaim(
  claim: Claim,
  transport: WebhookTransport,
): Promise<DeliveryResult & { final?: boolean }> {
  const attemptedAt = new Date();
  if (!claim.endpoint.enabled)
    return {
      ok: false,
      statusCode: null,
      error: "The endpoint is disabled.",
      final: true,
      attemptedAt,
      durationMs: 0,
    };
  const event = eventEnvelope(
    claim.event,
    claim.environment,
    claim.endpoint.apiVersion,
  );
  const { endpoint } = claim;
  return postWebhook(
    transport,
    endpoint.url,
    signingSecrets(endpoint, attemptedAt),
    event.id,
    JSON.stringify(event),
  );
}

/**
 * One pass of the webhook sender: it sends the due deliveries
 * of every Project, at least once each. It runs in the referral worker.
 */
export async function processWebhookBatch(
  db: DBType,
  transport: WebhookTransport,
  limit = 50,
) {
  let attempted = 0;
  let succeeded = 0;
  const failures: { deliveryId: string; cause: unknown }[] = [];
  const send = async (claim: Claim) => {
    const result = await sendClaim(claim, transport);
    // A failed settle leaves its claim to the lease and stops no other send.
    try {
      await settle(db, claim, result);
      if (result.ok) succeeded += 1;
    } catch (cause) {
      failures.push({ deliveryId: claim.delivery.id, cause });
    }
  };
  // Each group is claimed just before it is sent, so its lease covers only
  // its own sends; a slow endpoint holds one slot of its group, not the pass.
  while (attempted < limit) {
    const size = Math.min(sendConcurrency, limit - attempted);
    const claims = await claimDeliveries(db, size);
    attempted += claims.length;
    await Promise.all(claims.map(send));
    if (claims.length < size) break;
  }
  return { attempted, succeeded, failures };
}
