import { NextResponse } from "next/server";
import {
  createSessionToken,
  SESSION_COOKIE_NAME,
  verifyPasscode,
} from "@/lib/security";
import { isSessionAuthenticated } from "@/lib/session";

export async function GET() {
  return NextResponse.json({ authenticated: isSessionAuthenticated() });
}

export async function POST(req: Request) {
  try {
    const body = (await req.json()) as { passcode?: string };
    const passcode = typeof body.passcode === "string" ? body.passcode : "";
    if (!verifyPasscode(passcode)) {
      return NextResponse.json({ error: "Invalid passcode" }, { status: 401 });
    }

    const token = createSessionToken();
    const res = NextResponse.json({ authenticated: true });
    res.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 60 * 60 * 24 * 30,
    });
    return res;
  } catch {
    return NextResponse.json({ error: "Authentication failed" }, { status: 400 });
  }
}

export async function DELETE() {
  const res = NextResponse.json({ authenticated: false });
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
