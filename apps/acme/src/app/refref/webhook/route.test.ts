import { NextRequest } from "next/server";
import { Webhook } from "standardwebhooks";
import { beforeEach, expect, it, vi } from "vitest";
import { createUser, clearAllData } from "@/lib/state";
import { bonusStorage, clearStorageGrants } from "@/lib/storage";
import { verifyRefRefSignature } from "@/lib/refref-webhook";

const secret = `whsec_${Buffer.from("the secret of the ACME test endpoint").toString("base64")}`;
vi.mock("@/lib/refref-runtime-config", () => ({
  getRefRefConfig: () => ({ webhookSecret: secret }),
}));
const revoke = vi.hoisted(() => vi.fn<(rewardId: string) => Promise<void>>());
vi.mock("@/lib/refref-server", () => ({ revokeRefRefReward: revoke }));
import { POST } from "./route";

beforeEach(() => {
  clearAllData();
  clearStorageGrants();
  revoke.mockReset().mockResolvedValue(undefined);
});

/** Standard Webhooks headers from the reference library. */
const sign = (body: string, key = secret, at = new Date()) => ({
  "webhook-id": "wev_1",
  "webhook-timestamp": Math.floor(at.getTime() / 1000).toString(),
  "webhook-signature": new Webhook(key).sign("wev_1", at, body),
});

const event = (
  userId: string,
  overrides: Record<string, unknown> = {},
  type = "reward.earned",
) => ({
  id: "wev_1",
  type,
  apiVersion: "2026-10-04",
  occurredAt: "2026-10-02T12:00:00.000Z",
  projectId: "prj_1",
  environment: "live",
  data: {
    reward: {
      id: "erw_1",
      projectId: "prj_1",
      programId: "prg_1",
      ruleId: "bfr_1",
      termsVersionId: "rtv_1",
      eventId: "evt_1",
      beneficiaryRole: "referee",
      beneficiary: {
        participantId: "ptc_1",
        kind: "individual",
        externalId: userId,
      },
      benefitKind: "custom",
      money: null,
      discount: null,
      custom: {
        quantity: 500,
        customUnitId: "cun_1",
        unitKey: "storage_mb",
        unitName: "MB of storage",
        unitNamePlural: "MB of storage",
        validityDays: null,
      },
      earnedAt: "2026-10-02T12:00:00.000Z",
      fulfillmentStatus: "pending",
      fulfillment: null,
      revocation: null,
      delivery: {
        method: "operator",
        status: "pending",
        reason: "awaiting_operator",
      },
      void: null,
      ...overrides,
    },
  },
});

function post(body: string, headers: Record<string, string> = sign(body)) {
  return POST(
    new NextRequest("http://127.0.0.1:3003/refref/webhook", {
      method: "POST",
      headers,
      body,
    }),
  );
}

it("grants the storage of a signed custom reward once, however often it arrives", async () => {
  const user = createUser("ana@example.test", "pw", "Ana");
  const body = JSON.stringify(event(user.id));
  expect((await post(body)).status).toBe(204);
  expect((await post(body)).status).toBe(204);
  expect(bonusStorage(user.id)).toBe(500);
});

it("refuses a body that the secret did not sign", async () => {
  const user = createUser("ana@example.test", "pw", "Ana");
  const body = JSON.stringify(event(user.id));
  expect(
    (await post(body, sign(body, "whsec_dGhlIG90aGVyIHNlY3JldCBvZiBhIHRlc3Q=")))
      .status,
  ).toBe(401);
  expect((await post(body, {})).status).toBe(401);
  // Another ID than the signed one fails too.
  expect(
    (await post(body, { ...sign(body), "webhook-id": "wev_2" })).status,
  ).toBe(401);
  expect(
    (await post(body, sign(body, secret, new Date(Date.now() - 600_000))))
      .status,
  ).toBe(401);
  expect(bonusStorage(user.id)).toBe(0);
});

it("answers 404 for an unknown user, so RefRef retries", async () => {
  expect((await post(JSON.stringify(event("nobody")))).status).toBe(404);
});

it("answers 202 to Rewards that it does not grant, and 204 to other events", async () => {
  const user = createUser("ana@example.test", "pw", "Ana");
  const credit = event(user.id, {
    benefitKind: "credit",
    custom: null,
    money: {
      amountMinor: "100",
      netAmountMinor: "100",
      currency: "USD",
      currencyExponent: 2,
    },
  });
  const group = event(user.id, {
    beneficiary: { participantId: "ptc_2", kind: "group", externalId: user.id },
  });
  for (const body of [JSON.stringify(credit), JSON.stringify(group)])
    expect((await post(body)).status).toBe(202);
  const other = JSON.stringify({
    id: "wev_2",
    type: "participant.created",
    data: { participant: { participantId: "ptc_1" } },
  });
  expect((await post(other)).status).toBe(204);
  expect(bonusStorage(user.id)).toBe(0);
});

it("takes back the storage of a voided Reward after RefRef records the revocation", async () => {
  const user = createUser("ana@example.test", "pw", "Ana");
  await post(JSON.stringify(event(user.id)));
  const voided = JSON.stringify(event(user.id, {}, "reward.voided"));
  revoke.mockRejectedValueOnce(new Error("down"));
  expect((await post(voided)).status).toBe(502);
  expect(bonusStorage(user.id)).toBe(500);
  expect((await post(voided)).status).toBe(204);
  expect(revoke).toHaveBeenLastCalledWith("erw_1");
  expect(bonusStorage(user.id)).toBe(0);
  // A late or repeated `reward.earned` does not grant it again.
  expect((await post(JSON.stringify(event(user.id)))).status).toBe(202);
  expect(bonusStorage(user.id)).toBe(0);
  expect(revoke).toHaveBeenCalledTimes(2);
});

it("never grants a Reward that was voided before it was earned here", async () => {
  const user = createUser("ana@example.test", "pw", "Ana");
  expect(
    (await post(JSON.stringify(event(user.id, {}, "reward.voided")))).status,
  ).toBe(204);
  expect((await post(JSON.stringify(event(user.id)))).status).toBe(202);
  expect(bonusStorage(user.id)).toBe(0);
  expect(revoke).not.toHaveBeenCalled();
});

it("accepts either signature during a secret rotation", () => {
  const body = "{}";
  const next = "whsec_bmV4dCBzZWNyZXQgb2YgdGhlIGVuZHBvaW50";
  const signed = sign(body);
  const headers = {
    id: signed["webhook-id"],
    timestamp: signed["webhook-timestamp"],
    signature: `${sign(body, next)["webhook-signature"]} ${signed["webhook-signature"]}`,
  };
  expect(verifyRefRefSignature(body, headers, secret)).toBe(true);
  expect(verifyRefRefSignature(body, headers, next)).toBe(true);
  expect(
    verifyRefRefSignature(
      body,
      headers,
      "whsec_dGhpcmQgc2VjcmV0IG9mIHRoZSBlbmRwb2ludA==",
    ),
  ).toBe(false);
});
