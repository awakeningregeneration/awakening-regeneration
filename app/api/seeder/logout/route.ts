import { NextResponse } from "next/server";

/**
 * POST /api/seeder/logout
 *
 * Clears the cc_seeder_session cookie. No body, no auth check needed —
 * logging out an already-unauthenticated request is a harmless no-op.
 */
export async function POST() {
  const response = NextResponse.json({ success: true });
  response.cookies.set("cc_seeder_session", "", {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: 0,
  });
  return response;
}
