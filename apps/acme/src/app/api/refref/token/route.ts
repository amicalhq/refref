import { NextResponse } from "next/server";
import { cookies } from "next/headers";
import { getSession, getUserById } from "@/lib/state";
import { widgetToken } from "@/lib/refref-server";
export async function GET() {
  const session = getSession((await cookies()).get("session")?.value ?? "");
  const user = session ? getUserById(session.userId) : undefined;
  if (!user)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    return NextResponse.json(await widgetToken(user));
  } catch {
    return NextResponse.json(
      { error: "RefRef registration required" },
      { status: 409 },
    );
  }
}
