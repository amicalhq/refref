import { createHmac, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { getUserById } from "./state";
import { grantStorage, isGranted, markVoided, removeGrant } from "./storage";

/** The custom unit that ACME maps to bonus storage. */
const storageUnitKey = "storage_mb";
/** A signature older or newer than this is refused, against replays. */
const toleranceSeconds = 300;

/** The Standard Webhooks headers of a delivery. */
export interface RefRefSignatureHeaders {
  id: string | null;
  timestamp: string | null;
  signature: string | null;
}

/**
 * Whether the Standard Webhooks headers sign `rawBody` with `secret`, within
 * five minutes of `now`. The signed text is
 * `<webhook-id>.<webhook-timestamp>.<raw body>`, and the HMAC-SHA256 key is
 * the base64 text after `whsec_`. During a secret rotation,
 * `webhook-signature` has one `v1,<base64>` for each active secret.
 */
export function verifyRefRefSignature(
  rawBody: string,
  { id, timestamp, signature }: RefRefSignatureHeaders,
  secret: string,
  now = new Date(),
) {
  if (!id || !signature || !timestamp || !/^\d+$/.test(timestamp)) return false;
  if (Math.abs(now.getTime() / 1000 - Number(timestamp)) > toleranceSeconds)
    return false;
  if (!secret.startsWith("whsec_")) return false;
  const key = Buffer.from(secret.slice("whsec_".length), "base64");
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest();
  return signature.split(" ").some((part) => {
    if (!part.startsWith("v1,")) return false;
    const given = Buffer.from(part.slice(3), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}

/**
 * The fields of an event that ACME reads. Only these are parsed, so a new
 * event type or a new value elsewhere in the Reward does not fail a delivery.
 */
const eventSchema = z.object({
  type: z.string(),
  data: z
    .object({
      reward: z
        .object({
          id: z.string(),
          beneficiary: z.object({
            kind: z.string(),
            externalId: z.string(),
          }),
          custom: z
            .object({ unitKey: z.string(), quantity: z.number() })
            .nullable()
            .optional(),
          void: z.unknown().nullable().optional(),
        })
        .optional(),
    })
    .optional(),
});
export type RefRefEvent = z.infer<typeof eventSchema>;

/** Parses a delivery body; null when it is not an event. */
export function parseRefRefEvent(rawBody: string): RefRefEvent | null {
  try {
    const parsed = eventSchema.safeParse(JSON.parse(rawBody));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/**
 * Applies one verified event and returns the status to answer.
 * - `reward.earned` of the storage unit for an ACME user: grants the quantity
 *   once (204, which records the fulfillment). An unknown user gets 404, so
 *   RefRef retries. Another `reward.earned` gets 202: received, not granted,
 *   so RefRef records no fulfillment.
 * - `reward.voided`: takes back granted storage and tells RefRef (204); a
 *   failed call gets 502, so RefRef retries and the grant stays until then.
 * - Any other event type: nothing to do (204).
 */
export async function applyRefRefEvent(
  event: RefRefEvent,
  revoke: (rewardId: string) => Promise<void>,
): Promise<number> {
  const reward = event.data?.reward;
  if (!reward) return 204;
  if (event.type === "reward.voided") {
    markVoided(reward.id);
    if (!isGranted(reward.id)) return 204;
    // The grant goes only after RefRef records the revocation, so a retry
    // after a failed call revokes again.
    try {
      await revoke(reward.id);
    } catch {
      return 502;
    }
    removeGrant(reward.id);
    return 204;
  }
  if (event.type !== "reward.earned") return 204;
  // ACME users are individual participants named by their user ID.
  const userId =
    reward.beneficiary.kind === "individual"
      ? reward.beneficiary.externalId
      : null;
  if (reward.custom?.unitKey !== storageUnitKey || reward.void || !userId)
    return 202;
  if (!getUserById(userId)) return 404;
  // A Reward voided here earlier is not granted.
  return grantStorage(reward.id, userId, reward.custom.quantity) ? 204 : 202;
}
