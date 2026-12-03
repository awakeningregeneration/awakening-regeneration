import { createHmac } from "crypto";

/**
 * Seeder session authentication.
 *
 * The cc_seeder_session cookie contains an HMAC-signed JSON payload
 * with { seeder_id, handle, exp }. Sessions last 30 days.
 *
 * Two entry points:
 * - getSeederSession(req)          — for API routes (reads from Request)
 * - getSeederSessionFromCookieValue(value) — for Server Components
 *   (accepts the raw cookie string from next/headers cookies())
 */

const SESSION_SECRET = process.env.SEEDER_SESSION_SECRET!;

export type SeederSession = {
  seeder_id: string;
  handle: string;
};

/**
 * Core verification: takes the raw signed cookie string,
 * verifies HMAC signature and expiry, returns session or null.
 */
export function verifySeederCookie(signed: string): SeederSession | null {
  const parts = signed.split(".");
  if (parts.length !== 2) return null;

  const [payloadB64, sig] = parts;
  const json = Buffer.from(payloadB64, "base64url").toString();
  const expectedSig = createHmac("sha256", SESSION_SECRET)
    .update(json)
    .digest("base64url");

  if (sig !== expectedSig) return null;

  try {
    const payload = JSON.parse(json);
    if (typeof payload.exp === "number" && payload.exp < Date.now() / 1000) {
      return null;
    }
    return { seeder_id: payload.seeder_id, handle: payload.handle };
  } catch {
    return null;
  }
}

/**
 * For API routes: extract and verify session from a Request object.
 */
export function getSeederSession(req: Request): SeederSession | null {
  const cookieHeader = req.headers.get("cookie") || "";
  const cookies = Object.fromEntries(
    cookieHeader.split(";").map((c) => {
      const [key, ...rest] = c.trim().split("=");
      return [key, rest.join("=")];
    })
  );

  const token = cookies["cc_seeder_session"];
  if (!token) return null;

  return verifySeederCookie(token);
}

/**
 * For Server Components: accepts the raw cookie value string
 * (from cookies().get("cc_seeder_session")?.value).
 */
export function getSeederSessionFromCookieValue(
  value: string | undefined
): SeederSession | null {
  if (!value) return null;
  return verifySeederCookie(value);
}

/**
 * Validates a "return to this page after login" target before it's
 * ever used in a redirect — must be a relative, same-origin path
 * scoped to this specific seeder's own pages. Rejects protocol-
 * relative URLs ("//evil.com"), absolute URLs ("https://..."), and
 * any path outside this seeder's own /{handle} namespace. Returns
 * null (meaning: fall back to the default post-login destination)
 * for anything that doesn't pass.
 */
export function sanitizeInternalRedirect(
  next: string | null | undefined,
  handle: string
): string | null {
  if (!next) return null;
  if (!next.startsWith("/") || next.startsWith("//")) return null;
  if (next.includes("://")) return null;
  const prefix = `/${handle}`;
  if (next !== prefix && !next.startsWith(`${prefix}/`)) return null;
  return next;
}
