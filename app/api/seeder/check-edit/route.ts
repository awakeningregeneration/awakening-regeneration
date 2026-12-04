import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSession } from "@/app/lib/seederAuth";

/**
 * GET /api/seeder/check-edit?listing_id=xxx
 *
 * Checks whether the current user (via cc_seeder_session cookie)
 * is an authenticated seeder AND no steward has claimed this listing.
 * Any seeder may edit any unclaimed listing — the placing seeder
 * (placed_by_seeder_id) is preserved and never overwritten.
 * Once a steward claims, the seeder yields edit access — the tending
 * shifts to the steward. Used by the edit page to grant seeder_edit mode.
 *
 * When isPlacingSeeder is true, also returns the operational fields
 * (steward_email, no_public_email, outreach_status, bounce_info,
 * outreach_methods, outreach_notes, manual_outreach_at) that the public
 * /api/listings response no longer carries in full — see
 * SUSTAINABLE_GROWTH_ARCHITECTURE.md §3.1. This is the authenticated
 * path those fields now flow through for the seeder's own edit form,
 * so the authenticated seeder can still see and correct them (and so
 * the edit page never re-saves a blanked-out steward_email over a real
 * one just because the public fetch no longer carries it).
 */

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const listingId = searchParams.get("listing_id");

  if (!listingId) {
    return NextResponse.json({ isPlacingSeeder: false });
  }

  const session = getSeederSession(req);
  if (!session) {
    return NextResponse.json({ isPlacingSeeder: false });
  }

  const { data: listing } = await supabaseAdmin
    .from("listings")
    .select("placed_by_seeder_id, steward_id, steward_email, no_public_email, outreach_status, bounce_info, outreach_methods, outreach_notes, manual_outreach_at")
    .eq("id", listingId)
    .single();

  if (!listing) {
    return NextResponse.json({ isPlacingSeeder: false });
  }

  // Seeder yields edit access once a steward has claimed
  if (listing.steward_id) {
    return NextResponse.json({ isPlacingSeeder: false });
  }

  return NextResponse.json({
    isPlacingSeeder: true,
    handle: session.handle,
    steward_email: listing.steward_email,
    no_public_email: listing.no_public_email,
    outreach_status: listing.outreach_status,
    bounce_info: listing.bounce_info,
    outreach_methods: listing.outreach_methods,
    outreach_notes: listing.outreach_notes,
    manual_outreach_at: listing.manual_outreach_at,
  });
}
