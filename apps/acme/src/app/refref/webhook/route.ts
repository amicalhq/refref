import { NextRequest, NextResponse } from "next/server";
import { getRefRefConfig } from "@/lib/refref-runtime-config";
import { revokeRefRefReward } from "@/lib/refref-server";
import {
  applyRefRefEvent,
  parseRefRefEvent,
  verifyRefRefSignature,
} from "@/lib/refref-webhook";

/**
 * Receives RefRef webhook events. It verifies the Standard Webhooks
 * signature on the raw body before it reads the event, and grants
 * idempotently on the Reward ID, because a delivery can repeat.
 */
export async function POST(request: NextRequest) {
  const { webhookSecret } = getRefRefConfig();
  if (!webhookSecret)
    return NextResponse.json(
      { error: "Webhooks are not configured" },
      { status: 503 },
    );
  const rawBody = await request.text();
  if (
    !verifyRefRefSignature(
      rawBody,
      {
        id: request.headers.get("webhook-id"),
        timestamp: request.headers.get("webhook-timestamp"),
        signature: request.headers.get("webhook-signature"),
      },
      webhookSecret,
    )
  )
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  const event = parseRefRefEvent(rawBody);
  if (!event)
    return NextResponse.json({ error: "Not an event" }, { status: 400 });
  return new NextResponse(null, {
    status: await applyRefRefEvent(event, revokeRefRefReward),
  });
}
