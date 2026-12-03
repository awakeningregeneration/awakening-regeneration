import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { isTokenExpired } from "@/app/lib/stewardshipTokens";
import { sanitizeInternalRedirect } from "@/app/lib/seederAuth";
import { createHmac } from "crypto";

/**
 * GET /api/seeder/auth?token=xxx&next=/handle/admin
 *
 * Validates a magic-link token, marks it as used, creates a signed
 * session cookie, and redirects either to `next` (if present and
 * validated as belonging to this seeder's own pages — see
 * sanitizeInternalRedirect) or to the seeder's dashboard (or /start
 * if orientation is incomplete).
 *
 * Session length is 30 days for every seeder except the admin account
 * (the one matching ADMIN_SEEDER_EMAIL), which gets a 90-day cookie —
 * she's the sole admin and visits daily, so a long-lived session on
 * that one account avoids repeated magic-link requests without
 * weakening every other seeder's session.
 */

const SESSION_SECRET = process.env.SEEDER_SESSION_SECRET!;
const ADMIN_SEEDER_EMAIL = process.env.ADMIN_SEEDER_EMAIL;
const THIRTY_DAYS_S = 30 * 24 * 60 * 60;
const NINETY_DAYS_S = 90 * 24 * 60 * 60;

function signPayload(payload: object): string {
  const json = JSON.stringify(payload);
  const sig = createHmac("sha256", SESSION_SECRET)
    .update(json)
    .digest("base64url");
  return `${Buffer.from(json).toString("base64url")}.${sig}`;
}

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const token = searchParams.get("token");
  const nextParam = searchParams.get("next");

  if (!token) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // Look up token
  const { data: loginToken } = await supabaseAdmin
    .from("seeder_login_tokens")
    .select("id, seeder_id, expires_at, used_at")
    .eq("token", token)
    .single();

  if (
    !loginToken ||
    loginToken.used_at ||
    isTokenExpired(loginToken.expires_at)
  ) {
    // Try to find the seeder's handle for a better error redirect
    if (loginToken?.seeder_id) {
      const { data: s } = await supabaseAdmin
        .from("seeders")
        .select("url_handle")
        .eq("id", loginToken.seeder_id)
        .single();
      if (s?.url_handle) {
        return NextResponse.redirect(
          new URL(`/${s.url_handle}/login?error=invalid_token`, req.url)
        );
      }
    }
    return NextResponse.redirect(new URL("/", req.url));
  }

  // Mark token as used
  await supabaseAdmin
    .from("seeder_login_tokens")
    .update({ used_at: new Date().toISOString() })
    .eq("id", loginToken.id);

  // Get seeder details
  const { data: seeder } = await supabaseAdmin
    .from("seeders")
    .select("id, email, url_handle, orientation_completed_at")
    .eq("id", loginToken.seeder_id)
    .single();

  if (!seeder || !seeder.url_handle) {
    return NextResponse.redirect(new URL("/", req.url));
  }

  // Create signed session cookie
  const sessionLengthS =
    ADMIN_SEEDER_EMAIL && seeder.email === ADMIN_SEEDER_EMAIL ? NINETY_DAYS_S : THIRTY_DAYS_S;
  const exp = Math.floor(Date.now() / 1000) + sessionLengthS;
  const payload = { seeder_id: seeder.id, handle: seeder.url_handle, exp };
  const signed = signPayload(payload);

  // The orientation gate still applies regardless of `next` — an
  // incomplete orientation always goes to /start first, same as the
  // dashboard page's own gate.
  const redirectPath = seeder.orientation_completed_at
    ? sanitizeInternalRedirect(nextParam, seeder.url_handle) ?? `/${seeder.url_handle}`
    : `/${seeder.url_handle}/start`;

  const response = NextResponse.redirect(new URL(redirectPath, req.url));
  response.cookies.set("cc_seeder_session", signed, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: sessionLengthS,
  });

  return response;
}
