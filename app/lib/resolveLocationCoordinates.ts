/**
 * Shared multi-location coordinate resolution for the seeder and
 * steward save routes. For each submitted location, reuses the
 * existing stored lat/lng when its address/city/state exactly match an
 * existing, still-valid listing_locations row for this listing -
 * otherwise geocodes it fresh (Permanent tier, since the result is
 * stored long-term).
 *
 * Matching is by content (address + city + state), not by array
 * position or any id the client might send, so reordering the
 * submitted locations never forces a re-geocode. Each existing row is
 * matched to at most one submitted location. Client-supplied
 * coordinates are never trusted - lat/lng always comes from either a
 * verified existing row or a fresh Mapbox lookup; the client never
 * sends coordinates for these fields at all.
 *
 * Narrowly scoped to the "did the geocoding-relevant fields change"
 * question - it does not change geocodeForEdit's own query (city+state
 * only, matching its existing behavior), just whether that call
 * happens.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeCity, normalizeState } from "./normalize";
import { normalizeAddress } from "./duplicateCheck";

// Server-only geocoding token — never bundled to the browser, distinct
// from NEXT_PUBLIC_MAPBOX_TOKEN which is scoped to map display only.
const mapboxToken = process.env.MAPBOX_GEOCODING_TOKEN;

// Result is stored long-term (listing_locations.lat/lng) — Mapbox's
// Temporary Geocoding tier (the default) prohibits storing results for
// future use, so this call must use the v6 endpoint with permanent=true.
async function geocodeForEdit(city: string, state: string): Promise<{ lat: number; lng: number }> {
  if (!mapboxToken) throw new Error("No Mapbox token");
  const query = encodeURIComponent(`${city}, ${state}, USA`);
  const url = `https://api.mapbox.com/search/geocode/v6/forward?q=${query}&access_token=${mapboxToken}&limit=1&permanent=true`;
  const res = await fetch(url);
  const data = await res.json();
  const coordinates = data?.features?.[0]?.geometry?.coordinates;
  if (!coordinates) throw new Error(`Could not geocode ${city}, ${state}`);
  return { lng: coordinates[0], lat: coordinates[1] };
}

export type IncomingLocation = {
  address?: string | null;
  city?: string | null;
  state?: string | null;
};

export type ResolvedLocation = {
  listing_id: string;
  address: string | null;
  city: string;
  state: string;
  lat: number;
  lng: number;
};

type ExistingRow = {
  id: string;
  address: string | null;
  city: string | null;
  state: string | null;
  lat: number | null;
  lng: number | null;
};

function isValidCoord(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

export type ResolveResult = {
  resolved: ResolvedLocation[];
  /** Every row that existed for this listing before resolution ran —
   * the full set, not just the ones a submitted location matched
   * against. The caller deletes exactly these ids once the replacement
   * rows are safely inserted, so any stray duplicate left behind by a
   * previously-failed delete gets swept up too. */
  existingIds: string[];
};

export async function resolveLocationCoordinates(
  supabase: SupabaseClient,
  listingId: string,
  incoming: IncomingLocation[]
): Promise<ResolveResult> {
  const { data: existingRows, error: fetchErr } = await supabase
    .from("listing_locations")
    .select("id, address, city, state, lat, lng")
    .eq("listing_id", listingId);
  // A failed fetch must abort rather than silently proceed as if this
  // listing had no existing locations — that would both re-geocode
  // everything needlessly and, worse, hand the caller an empty
  // existingIds so a stale duplicate from an earlier failed delete
  // would never get cleaned up.
  if (fetchErr) throw fetchErr;

  const available: ExistingRow[] = (existingRows ?? []) as ExistingRow[];
  const existingIds = available.map((row) => row.id);
  const consumed = new Set<string>();

  function findMatch(loc: IncomingLocation): ExistingRow | undefined {
    const city = normalizeCity(loc.city ?? undefined);
    const state = normalizeState(loc.state ?? undefined);
    const address = normalizeAddress(loc.address);

    return available.find((row) => {
      if (consumed.has(row.id)) return false;
      if (!isValidCoord(row.lat) || !isValidCoord(row.lng)) return false;
      if (normalizeCity(row.city ?? undefined) !== city) return false;
      if (normalizeState(row.state ?? undefined) !== state) return false;
      if (normalizeAddress(row.address) !== address) return false;
      return true;
    });
  }

  const resolved: ResolvedLocation[] = [];

  // Sequential, not Promise.all — a match needs no network call at
  // all, and reserving matched rows one at a time (via `consumed`)
  // keeps duplicate incoming entries from both claiming the same
  // existing row.
  for (const loc of incoming) {
    const match = findMatch(loc);
    if (match) {
      consumed.add(match.id);
      resolved.push({
        listing_id: listingId,
        address: loc.address?.trim() || null,
        city: loc.city?.trim() || "",
        state: loc.state?.trim() || "",
        lat: match.lat as number,
        lng: match.lng as number,
      });
    } else {
      const coords = await geocodeForEdit(loc.city?.trim() || "", loc.state?.trim() || "");
      resolved.push({
        listing_id: listingId,
        address: loc.address?.trim() || null,
        city: loc.city?.trim() || "",
        state: loc.state?.trim() || "",
        lat: coords.lat,
        lng: coords.lng,
      });
    }
  }

  return { resolved, existingIds };
}

export type LocationSyncPlan =
  | { kind: "clear" }
  | { kind: "replace"; inserts: ResolvedLocation[]; existingIds: string[] };

/**
 * Resolution phase only — no writes. Call this before any database
 * mutation (including the primary listing's own update), so a failed
 * geocode here is caught while the database is still untouched. A
 * submitted array of 0 or 1 locations means "no secondary locations" -
 * listing_locations holds only the secondary ones (the primary
 * address/coords live on `listings` itself) - so the plan is simply to
 * clear every existing row for this listing.
 */
export async function prepareLocationSync(
  supabase: SupabaseClient,
  listingId: string,
  incoming: IncomingLocation[]
): Promise<LocationSyncPlan> {
  if (incoming.length > 1) {
    const { resolved, existingIds } = await resolveLocationCoordinates(supabase, listingId, incoming);
    return { kind: "replace", inserts: resolved, existingIds };
  }
  return { kind: "clear" };
}

/**
 * Write phase for a plan already produced by prepareLocationSync.
 *
 * Insert-before-delete, not delete-then-insert: the replacement rows
 * are written first, and the originals are only removed — by their
 * specific captured ids, never a blanket listing_id delete — once that
 * insert has been confirmed to succeed. A failed insert throws before
 * anything is deleted, so existing locations are never lost; a failed
 * delete leaves old and new rows briefly coexisting (duplicated, not
 * lost), and the next successful save's fresh existingIds capture
 * cleans up whatever is left over. listing_locations has no uniqueness
 * constraint beyond its primary key, so this momentary duplication
 * never conflicts.
 *
 * Both failure modes throw (never silently swallowed) so the caller's
 * catch block actually logs them.
 */
export async function applyLocationSync(
  supabase: SupabaseClient,
  listingId: string,
  plan: LocationSyncPlan
): Promise<void> {
  if (plan.kind === "replace") {
    const { error: insertErr } = await supabase.from("listing_locations").insert(plan.inserts);
    if (insertErr) throw insertErr;

    if (plan.existingIds.length > 0) {
      const { error: deleteErr } = await supabase
        .from("listing_locations")
        .delete()
        .in("id", plan.existingIds);
      if (deleteErr) throw deleteErr;
    }
  } else {
    const { error: deleteErr } = await supabase
      .from("listing_locations")
      .delete()
      .eq("listing_id", listingId);
    if (deleteErr) throw deleteErr;
  }
}

/** Convenience wrapper combining both phases, for callers that don't
 * need to interleave location resolution with other writes. */
export async function syncListingLocations(
  supabase: SupabaseClient,
  listingId: string,
  incoming: IncomingLocation[]
): Promise<void> {
  const plan = await prepareLocationSync(supabase, listingId, incoming);
  await applyLocationSync(supabase, listingId, plan);
}
