"use client";

/**
 * Durable referral attribution, client-side.
 *
 * The previous implementation wrote `?ref=` to localStorage on the
 * /founders/join page but never read it back anywhere — so attribution
 * only survived if the referral param was still literally in the URL
 * at the moment of checkout. This replaces that with a cookie (so it
 * survives across the map, Founding Steward pages, checkout, and
 * Bridge the Commons — not just whichever page happened to write to
 * localStorage) and an explicit read-back used as a fallback wherever
 * a referral code is needed.
 *
 * First-touch wins: once a code is captured, a later visit with a
 * *different* ref code does not overwrite it. This matches the
 * precedence principle already established for listing-vs-referral
 * attribution (the earlier act of relationship-building is credited),
 * applied consistently to referral-vs-referral as well.
 */

const COOKIE_NAME = "cc_ref";
const COOKIE_MAX_AGE_DAYS = 30;

function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(
    new RegExp("(?:^|; )" + name.replace(/[.$?*|{}()[\]\\/+^]/g, "\\$&") + "=([^;]*)")
  );
  return match ? decodeURIComponent(match[1]) : null;
}

function setCookie(name: string, value: string, maxAgeDays: number) {
  if (typeof document === "undefined") return;
  const maxAgeSeconds = maxAgeDays * 24 * 60 * 60;
  document.cookie = `${name}=${encodeURIComponent(value)}; max-age=${maxAgeSeconds}; path=/; SameSite=Lax`;
}

/**
 * Call on mount from anywhere a `?ref=` param might appear (the map,
 * Founding Steward pages, Bridge the Commons). Captures it durably if
 * nothing is already stored — first-touch wins, so visiting a second
 * seeder's link later doesn't silently reassign credit.
 */
export function captureReferralCode(refParam: string | null | undefined) {
  if (!refParam) return;
  const existing = getCookie(COOKIE_NAME);
  if (existing) return;
  setCookie(COOKIE_NAME, refParam, COOKIE_MAX_AGE_DAYS);
}

/**
 * Resolves the referral code to use right now: strict first-touch for
 * the full 30-day window — a previously-captured cookie always wins,
 * even over a different `?ref=` live in the current URL. Only falls
 * back to the live param when nothing has been captured yet (e.g. this
 * is the very first touch). Manual correction for edge cases where
 * this default isn't the right call is an admin capability, not a
 * client-side override.
 */
export function resolveReferralCode(refParam: string | null | undefined): string | undefined {
  return getCookie(COOKIE_NAME) || refParam || undefined;
}
