import { NextRequest, NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession, getUserById } from "@/lib/state";
import { paymentInputSchema, recordDemoPayment } from "@/lib/refref-server";
export async function POST(request: NextRequest) {
  const session = getSession((await cookies()).get("session")?.value ?? "");
  const user = session ? getUserById(session.userId) : undefined;
  if (!user)
    return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const input = paymentInputSchema.safeParse(
    await request.json().catch(() => null),
  );
  if (!input.success)
    return NextResponse.json({ error: "Invalid purchase" }, { status: 400 });
  try {
    return NextResponse.json(await recordDemoPayment(user, input.data));
  } catch {
    return NextResponse.json(
      { error: "Purchase intake pending. Retry the same requestId." },
      { status: 503 },
    );
  }
}
