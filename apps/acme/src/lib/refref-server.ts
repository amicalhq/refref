import { cookies } from "next/headers";
import { SignJWT } from "jose";
import {
  v1ErrorSchema,
  type actorRefSchema,
  type PaidHistoryEvidenceIntake,
  type PurchaseEventIntake,
  type SignupEventIntake,
  type SubscriptionFactIntake,
} from "@refref/api-contracts/v1";
import { z } from "zod";
import {
  getRefRefConfig,
  type RefRefRuntimeConfig,
} from "./refref-runtime-config";
import type { User } from "./state";

/** The first-party cookie in which the RefRef landing script keeps the
 * browser's handle. */
const handleCookie = "refref_handle";
const successSchema = z.object({ success: z.literal(true) });
const eventSchema = successSchema.extend({ eventId: z.string() });
const apiUrl = () => process.env.REFREF_API_URL || "http://localhost:3001";

async function refrefRequest<S extends z.ZodType>(
  config: RefRefRuntimeConfig,
  path: string,
  contract: S,
  body?: unknown,
): Promise<z.output<S>> {
  const response = await fetch(`${apiUrl()}/v1${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", "X-Api-Key": config.apiKey },
    body: body === undefined ? undefined : JSON.stringify(body),
    cache: "no-store",
  });
  if (!response.ok) {
    const error = v1ErrorSchema.safeParse(
      await response.json().catch(() => undefined),
    );
    const code = error.success ? ` ${error.data.error.code}` : "";
    throw new Error(
      `RefRef operation ${path.split("?")[0]} failed (${response.status}${code}).`,
    );
  }
  return contract.parse(await response.json());
}

type Commencement = Extract<
  SubscriptionFactIntake,
  { kind: "subscription.started" }
>;

/**
 * Tells RefRef that ACME took back the storage of a voided Reward, so the
 * Reward shows as revoked.
 */
export async function revokeRefRefReward(rewardId: string) {
  const config = getRefRefConfig();
  await refrefRequest(
    config,
    `/rewards/${encodeURIComponent(rewardId)}/revocation`,
    successSchema,
    { projectId: config.projectId },
  );
}

type SubscriptionRecord = {
  id: string;
  accepted: boolean;
  payload: Commencement;
};
type Payment = {
  id: string;
  projectId: string;
  userId: string;
  planId: string;
  paidAt: string;
  payload: PurchaseEventIntake;
  history?: PaidHistoryEvidenceIntake;
};
type IntegrationState = {
  signups: Map<string, SignupEventIntake>;
  subscriptions: Map<string, SubscriptionRecord>;
  payments: Map<string, Payment>;
  jobs: Map<string, Promise<unknown>>;
};
const globalState = globalThis as typeof globalThis & {
  acmeIntegration?: IntegrationState;
};
const state = (globalState.acmeIntegration ??= {
  signups: new Map<string, SignupEventIntake>(),
  subscriptions: new Map<string, SubscriptionRecord>(),
  payments: new Map<string, Payment>(),
  jobs: new Map<string, Promise<unknown>>(),
});
export function clearIntegrationState() {
  state.signups.clear();
  state.subscriptions.clear();
  state.payments.clear();
  state.jobs.clear();
}

/** ACME names each user as an individual participant, with the user ID as
 * its external ID. The user is also the actor of its own facts. */
const participantOf = (user: User): z.infer<typeof actorRefSchema> => ({
  kind: "individual",
  externalId: user.id,
});

/** Enrollment and code creation resolve or create the participant, so ACME
 * can enroll the user before it sends the signup. Account creation is the
 * identity moment: the signup identifies the handle of the browser, if it
 * has one. A retry sends the first payload. */
async function registerSignup(user: User) {
  const config = getRefRefConfig();
  const participant = participantOf(user);
  await refrefRequest(config, "/enrollments", successSchema, {
    projectId: config.projectId,
    participant,
    programId: config.programId,
  });
  await refrefRequest(config, "/referral-codes", successSchema, {
    projectId: config.projectId,
    participant,
    programId: config.programId,
  });
  const key = `${config.projectId}:${user.id}`;
  let signup = state.signups.get(key);
  if (!signup) {
    const handle = (await cookies()).get(handleCookie)?.value;
    signup = {
      type: "signup",
      projectId: config.projectId,
      sourceEventId: `signup:${user.id}`,
      participant,
      actor: participant,
      occurredAt: user.createdAt.toISOString(),
      ...(handle && { identify: { handle } }),
    };
    state.signups.set(key, signup);
  }
  await refrefRequest(config, "/track/events", eventSchema, signup);
  user.refref = { projectId: config.projectId };
}

export async function widgetToken(user: User) {
  const config = getRefRefConfig();
  if (!user.refref || user.refref.projectId !== config.projectId)
    throw new Error("This account has not completed RefRef registration.");
  const { kind, externalId } = participantOf(user);
  // The token names the Program that the Widget shows.
  const token = await new SignJWT({
    programId: config.programId,
    // Read the links, the referrals, and the Rewards.
    scope: "widget:read",
    participantKind: kind,
  })
    .setProtectedHeader({ alg: "HS256", typ: "refref-widget+jwt" })
    .setAudience("refref-widget")
    .setSubject(externalId)
    .setIssuedAt()
    .setExpirationTime("15m")
    .sign(new TextEncoder().encode(config.clientSecret));
  return { token };
}

const plans = {
  basic: { name: "Basic Plan", amount: "999" },
  pro: { name: "Pro Plan", amount: "2999" },
  enterprise: { name: "Enterprise Plan", amount: "9999" },
} as const;
export const paymentInputSchema = z.strictObject({
  planId: z.enum(["basic", "pro", "enterprise"]),
  requestId: z.string().uuid(),
});

/** Demo billing ledger: the server records a fully paid invoice; no payment provider is claimed. */
async function recordPayment(
  user: User,
  input: z.infer<typeof paymentInputSchema>,
) {
  const config = getRefRefConfig();
  const participant = participantOf(user);
  const paymentKey = `${config.projectId}:${user.id}:${input.requestId}`;
  let payment = state.payments.get(paymentKey);
  if (payment && payment.planId !== input.planId)
    throw new Error("Payment operation already identifies another plan.");
  if (!payment) {
    const subscriptionKey = `${config.projectId}:${user.id}:${input.planId}`;
    let subscription = state.subscriptions.get(subscriptionKey);
    if (!subscription) {
      const id = `acme-sub:${user.id}:${input.planId}`;
      subscription = {
        id,
        accepted: false,
        payload: {
          projectId: config.projectId,
          participant,
          actor: participant,
          externalSubscriptionId: id,
          kind: "subscription.started",
          commencementPhase: "active",
          occurredAt: new Date().toISOString(),
        },
      };
      state.subscriptions.set(subscriptionKey, subscription);
    }
    if (!subscription.accepted) {
      await refrefRequest(
        config,
        "/subscriptions/facts",
        successSchema,
        subscription.payload,
      );
      subscription.accepted = true;
    }
    const id = `acme-invoice:${input.requestId}`;
    const paidAt = new Date().toISOString();
    const amount = plans[input.planId].amount;
    payment = {
      id,
      projectId: config.projectId,
      userId: user.id,
      planId: input.planId,
      paidAt,
      payload: {
        type: "purchase",
        projectId: config.projectId,
        participant,
        actor: participant,
        purchase: {
          resourceType: "invoice",
          externalResourceId: id,
          externalSubscriptionId: subscription.id,
          paidAt,
          currency: "USD",
          currencyExponent: 2,
          paidAmountMinor: amount,
          taxMinor: "0",
          commissionableAmountMinor: amount,
        },
      },
    };
    state.payments.set(paymentKey, payment);
  }
  const result = await refrefRequest(
    config,
    "/track/events",
    eventSchema,
    payment.payload,
  );
  // One participant proof per payment serves every purchase rule.
  // Coverage starts at signup, which is also the signup Event and binding time,
  // and lists every payment of the user since then.
  if (!payment.history) {
    const from = user.createdAt.toISOString();
    const purchases = [...state.payments.values()].filter(
      (p) =>
        p.projectId === config.projectId &&
        p.userId === user.id &&
        p.paidAt >= from &&
        p.paidAt <= payment.paidAt,
    );
    payment.history = {
      projectId: config.projectId,
      sourceEvidenceId: `history:${payment.id}`,
      participant,
      coverage: {
        from,
        through: payment.paidAt,
        complete: true,
        purchaseKeys: purchases.map((p) => ({
          resourceType: "invoice",
          externalResourceId: p.id,
        })),
      },
      sourceSnapshot: {
        source: "ACME server demo ledger",
        invoiceIds: purchases.map((p) => p.id),
      },
    };
  }
  await refrefRequest(
    config,
    "/evidence/paid-history",
    successSchema,
    payment.history,
  );
  return {
    success: true,
    eventId: result.eventId,
    invoiceId: payment.id,
    externalSubscriptionId: payment.payload.purchase.externalSubscriptionId,
    amountMinor: payment.payload.purchase.paidAmountMinor,
    currency: "USD",
  };
}

async function withUserOperation<T>(
  userId: string,
  operation: () => Promise<T>,
) {
  const previous = state.jobs.get(userId) ?? Promise.resolve();
  const work = previous.catch(() => undefined).then(operation);
  state.jobs.set(userId, work);
  try {
    return await work;
  } finally {
    if (state.jobs.get(userId) === work) state.jobs.delete(userId);
  }
}

export const registerAcmeSignup = (user: User) =>
  withUserOperation(user.id, () => registerSignup(user));

export const recordDemoPayment = (
  user: User,
  input: z.infer<typeof paymentInputSchema>,
) => withUserOperation(user.id, () => recordPayment(user, input));
