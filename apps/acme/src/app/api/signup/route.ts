import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createUser,
  createSession,
  getUserByEmail,
  verifyPassword,
} from "@/lib/state";
import { registerAcmeSignup } from "@/lib/refref-server";
const input = z.object({
  name: z.string().min(1),
  email: z.string().min(1),
  password: z.string().min(1),
});

export async function POST(request: NextRequest) {
  try {
    // Validate input
    const body = input.safeParse(await request.json().catch(() => null));
    if (!body.success) {
      return NextResponse.json(
        { error: "Name, email, and password are required" },
        { status: 400 },
      );
    }
    const { name, email, password } = body.data;

    // Create user
    let user;
    try {
      const previous = getUserByEmail(email);
      user =
        previous && !previous.refref && verifyPassword(previous, password)
          ? previous
          : createUser(email, password, name);
    } catch (error) {
      return NextResponse.json(
        {
          error:
            error instanceof Error ? error.message : "Failed to create user",
        },
        { status: 400 },
      );
    }

    await registerAcmeSignup(user);

    // Create session
    const session = createSession(user.id);

    // Create response with session cookie
    const response = NextResponse.json(
      {
        success: true,
        user: {
          id: user.id,
          email: user.email,
          name: user.name,
        },
      },
      { status: 201 },
    );

    // Set session cookie
    response.cookies.set("session", session.id, {
      httpOnly: true,
      // Secure only on HTTPS: the demo also runs on http://localhost.
      secure: request.nextUrl.protocol === "https:",
      sameSite: "lax",
      maxAge: 60 * 60 * 24, // 24 hours
      path: "/",
    });

    return response;
  } catch (error) {
    console.error("Signup error:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
