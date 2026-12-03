/**
 * Core seeder-compensation accounting — pure functions, no I/O.
 *
 * Confirmed vs. projected (required by Ren, 2026-12): elapsed time
 * alone is never earned compensation. "Confirmed" reflects payments
 * Stripe (or a manually-recorded direct contribution) has actually
 * shown as received. "Projected" is informational only — what would
 * accrue if a subscription keeps paying for its remaining months —
 * and must never be treated as payable.
 */

export const ONE_TIME_RATE = 0.15;
export const RECURRING_RATE = 0.25;
export const MAX_RECURRING_MONTHS = 12;

export type OneTimeCompensation = {
  grossCents: number;
  refundedCents: number;
  netCents: number;
  compensationCents: number;
};

/**
 * One-time compensation, net of any refund, applied proportionately.
 * A full refund zeroes compensation; a partial refund reduces it by
 * the same proportion — never negative, never more than the original.
 */
export function computeOneTimeCompensation(
  grossCents: number,
  refundedCents: number = 0
): OneTimeCompensation {
  const clampedRefund = Math.max(0, Math.min(refundedCents, grossCents));
  const netCents = grossCents - clampedRefund;
  const compensationCents = Math.round(netCents * ONE_TIME_RATE);
  return { grossCents, refundedCents: clampedRefund, netCents, compensationCents };
}

export type RecurringCompensation = {
  monthsConfirmed: number;
  monthlyAmountCents: number;
  confirmedCents: number;
  monthsRemainingInWindow: number;
  projectedRemainingCents: number;
};

/**
 * Recurring compensation. `confirmedCents` is the only payable figure —
 * derived strictly from `monthsConfirmed` (a count of invoices Stripe
 * has actually marked paid, capped upstream at 12). `projectedCents` is
 * what the remaining months of the 12-month window would add if the
 * subscription keeps paying — shown separately, never summed into a
 * balance owed.
 */
export function computeRecurringCompensation(
  monthsConfirmed: number,
  monthlyAmountCents: number,
  refundedCents: number = 0
): RecurringCompensation {
  const clampedMonths = Math.max(0, Math.min(monthsConfirmed, MAX_RECURRING_MONTHS));
  const grossConfirmedCents = clampedMonths * monthlyAmountCents;
  const netConfirmedCents = Math.max(0, grossConfirmedCents - refundedCents);
  const confirmedCents = Math.round(netConfirmedCents * RECURRING_RATE);
  const monthsRemainingInWindow = MAX_RECURRING_MONTHS - clampedMonths;
  const projectedRemainingCents = Math.round(
    monthsRemainingInWindow * monthlyAmountCents * RECURRING_RATE
  );
  return {
    monthsConfirmed: clampedMonths,
    monthlyAmountCents,
    confirmedCents,
    monthsRemainingInWindow,
    projectedRemainingCents,
  };
}

export type AttributionSource = "referral_link" | "listing_conversion" | "bridge_manual" | "in_person_manual";

export type AttributionCandidate = {
  seederId: string;
  source: AttributionSource;
};

export type AttributionResolution =
  | { kind: "none" }
  | { kind: "resolved"; seederId: string; source: AttributionSource }
  | { kind: "conflict"; candidates: AttributionCandidate[] };

/**
 * Precedence + dedup for however many attribution signals apply to one
 * contribution. Listing-conversion takes precedence over a referral
 * link when they name the *same* seeder (the earlier act of placing
 * the listing is credited, per the original design). When they name
 * *different* seeders, neither is resolved automatically — the result
 * is a conflict, to be held for manual review, never silently decided
 * and never payable until resolved.
 */
export function resolveAttribution(candidates: AttributionCandidate[]): AttributionResolution {
  const present = candidates.filter(Boolean);
  if (present.length === 0) return { kind: "none" };

  const distinctSeederIds = Array.from(new Set(present.map((c) => c.seederId)));
  if (distinctSeederIds.length > 1) {
    return { kind: "conflict", candidates: present };
  }

  const seederId = distinctSeederIds[0];
  const bySource = (source: AttributionSource) => present.find((c) => c.source === source);
  const winner =
    bySource("listing_conversion") ??
    bySource("bridge_manual") ??
    bySource("in_person_manual") ??
    bySource("referral_link")!;

  return { kind: "resolved", seederId, source: winner.source };
}

export type ListingAttributionLookup = {
  listingId: string;
  placedBySeederId: string;
  stewardEmails: string[]; // every email that can legitimately speak for this listing right now
};

function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/**
 * Matches a contributor's email against seeded listings to find a
 * listing-conversion attribution. Works for both claimed and unclaimed
 * listings: the caller supplies, per listing, every email that
 * currently represents it — for an unclaimed listing that's just
 * `listings.steward_email` (set at placement, before any claim); for a
 * claimed one it's the active steward's email instead (the claim may
 * have changed who that is). Case-insensitive, exact match only — no
 * fuzzy/domain matching, which would risk crediting the wrong seeder.
 */
export function matchContributorToListing(
  contributorEmail: string,
  listings: ListingAttributionLookup[]
): ListingAttributionLookup | null {
  const target = normalizeEmail(contributorEmail);
  if (!target) return null;
  return (
    listings.find((listing) =>
      listing.stewardEmails.some((email) => normalizeEmail(email) === target)
    ) ?? null
  );
}

export type SeederReferralRow = {
  id: string;
  tier: string | null;
  amount: number | null; // cents — full gift amount for one-time rows, monthly amount for recurring rows
  payout_amount: number | null;
  months_confirmed: number | null;
  refunded_cents: number | null;
  needs_review: boolean | null;
  status: string | null; // "active" | "canceled" | "completed" (one-time)
};

export type SeederCompensationSummary = {
  confirmedEarnedCents: number; // payable total — excludes needs_review rows entirely
  projectedRemainingCents: number; // informational only, active recurring rows, never payable
  needsReviewCount: number;
};

/**
 * Rolls up a seeder's seeder_referrals rows into the one figure that's
 * ever payable (confirmedEarnedCents) and one that's informational only
 * (projectedRemainingCents). A needs_review row contributes to neither —
 * disputed attribution can't become payable before Ren resolves it,
 * structurally, not just by convention.
 */
export function summarizeSeederCompensation(rows: SeederReferralRow[]): SeederCompensationSummary {
  let confirmedEarnedCents = 0;
  let projectedRemainingCents = 0;
  let needsReviewCount = 0;

  for (const row of rows) {
    if (row.needs_review) {
      needsReviewCount += 1;
      continue;
    }

    const amount = row.amount ?? 0;
    const refunded = row.refunded_cents ?? 0;

    if (row.tier === "gift") {
      confirmedEarnedCents += computeOneTimeCompensation(amount, refunded).compensationCents;
    } else {
      const recurring = computeRecurringCompensation(row.months_confirmed ?? 0, amount, refunded);
      confirmedEarnedCents += recurring.confirmedCents;
      if (row.status === "active") {
        projectedRemainingCents += recurring.projectedRemainingCents;
      }
    }
  }

  return { confirmedEarnedCents, projectedRemainingCents, needsReviewCount };
}
