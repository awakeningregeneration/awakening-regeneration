import type { SupabaseClient } from "@supabase/supabase-js";
import { matchContributorToListing, type ListingAttributionLookup } from "@/app/lib/seederCompensation";

/**
 * Finds a listing-conversion match for a contributor's email, covering
 * both claimed and unclaimed listings (see matchContributorToListing).
 * Only considers seeded listings (placed_by_seeder_id set) — an
 * organic/community-submitted listing has no seeder to credit.
 */
export async function findListingAttribution(
  supabase: SupabaseClient,
  contributorEmail: string
): Promise<{ listingId: string; seederId: string } | null> {
  if (!contributorEmail) return null;

  const candidates: ListingAttributionLookup[] = [];

  // Unclaimed listings: the placement-time steward_email is the only
  // email that currently represents the business.
  const { data: unclaimed } = await supabase
    .from("listings")
    .select("id, placed_by_seeder_id, steward_email")
    .ilike("steward_email", contributorEmail)
    .not("placed_by_seeder_id", "is", null);

  for (const l of unclaimed ?? []) {
    if (l.steward_email) {
      candidates.push({
        listingId: l.id,
        placedBySeederId: l.placed_by_seeder_id,
        stewardEmails: [l.steward_email],
      });
    }
  }

  // Claimed listings: the active steward's email may differ from the
  // original placement-time steward_email. `listings` has two FKs to
  // this pair of tables (listings.steward_id -> stewards.id, and
  // stewards.listing_id -> listings.id) — the constraint name must be
  // explicit or PostgREST can't disambiguate which relationship to embed.
  const { data: stewardMatches } = await supabase
    .from("stewards")
    .select("listing_id, email, listings!stewards_listing_id_fkey(placed_by_seeder_id)")
    .ilike("email", contributorEmail)
    .eq("status", "active")
    .not("listings.placed_by_seeder_id", "is", null);

  for (const s of (stewardMatches ?? []) as unknown as Array<{
    listing_id: string;
    email: string;
    listings: { placed_by_seeder_id: string };
  }>) {
    candidates.push({
      listingId: s.listing_id,
      placedBySeederId: s.listings.placed_by_seeder_id,
      stewardEmails: [s.email],
    });
  }

  const match = matchContributorToListing(contributorEmail, candidates);
  if (!match) return null;

  return { listingId: match.listingId, seederId: match.placedBySeederId };
}
