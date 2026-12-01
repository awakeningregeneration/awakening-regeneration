/**
 * Shared duplicate-location matching, aware of both a listing's own
 * primary address and its linked listing_locations rows (multi-location
 * businesses). Used by the check-duplicate preview endpoint and the
 * seeder place-listing route, so both see the same, single definition
 * of "this is already on the map."
 *
 * Matching rule: same normalized business name AND same normalized city.
 * When both sides also have an address, they must agree too - this is
 * what lets two genuinely separate locations of the same business in
 * the same city coexist without tripping a false duplicate. When an
 * address is missing on either side, falls back to the city-only match
 * that was the existing behavior, so thin data never weakens protection
 * below what it was before.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizeName, normalizeCity } from "./normalize";

export type LocationCandidate = {
  city?: string | null;
  address?: string | null;
};

export type DuplicateMatch = {
  /** Index into the candidates array that was passed in (0 = primary). */
  index: number;
  listingId: string;
  listingTitle: string;
  /** The matched listing's own state/county (not the specific linked
   * location's) — kept consistent with the existing map deep-link
   * mechanism, which navigates by the parent listing's id/state/county. */
  listingState: string | null;
  listingCounty: string | null;
  matchedCity: string;
  matchedAddress: string | null;
  matchType: "primary" | "linked_location";
  /** "address" = both sides had an address and they agreed (high confidence).
   *  "city_only" = address missing on one side, matched on city alone (same
   *  standard the existing single-location check already used). */
  confidence: "address" | "city_only";
};

export function normalizeAddress(value?: string | null): string {
  if (!value) return "";
  return value.trim().toLowerCase().replace(/\s+/g, " ");
}

export async function findDuplicateLocations(
  supabase: SupabaseClient,
  businessName: string,
  candidates: LocationCandidate[]
): Promise<DuplicateMatch[]> {
  const normalizedName = normalizeName(businessName);
  if (!normalizedName) return [];

  const { data: listingRows } = await supabase
    .from("listings")
    .select("id, title, city, address, state, county")
    .eq("normalized_name", normalizedName)
    .eq("status", "active");

  if (!listingRows || listingRows.length === 0) return [];

  const listingIds = listingRows.map((l) => l.id as string);
  const { data: linkedLocations } = await supabase
    .from("listing_locations")
    .select("listing_id, city, address")
    .in("listing_id", listingIds);

  type KnownLocation = {
    listingId: string;
    listingTitle: string;
    listingState: string | null;
    listingCounty: string | null;
    city: string;
    address: string | null;
    type: "primary" | "linked_location";
  };

  const known: KnownLocation[] = [
    ...listingRows.map((l) => ({
      listingId: l.id as string,
      listingTitle: (l.title as string) ?? "",
      listingState: (l.state as string | null) ?? null,
      listingCounty: (l.county as string | null) ?? null,
      city: (l.city as string) ?? "",
      address: (l.address as string | null) ?? null,
      type: "primary" as const,
    })),
    ...(linkedLocations ?? []).map((loc) => {
      const parent = listingRows.find((l) => l.id === loc.listing_id);
      return {
        listingId: loc.listing_id as string,
        listingTitle: (parent?.title as string) ?? "",
        listingState: (parent?.state as string | null) ?? null,
        listingCounty: (parent?.county as string | null) ?? null,
        city: (loc.city as string) ?? "",
        address: (loc.address as string | null) ?? null,
        type: "linked_location" as const,
      };
    }),
  ];

  const matches: DuplicateMatch[] = [];

  candidates.forEach((candidate, index) => {
    const candCity = normalizeCity(candidate.city ?? undefined);
    if (!candCity) return;
    const candAddress = normalizeAddress(candidate.address);

    for (const k of known) {
      if (normalizeCity(k.city) !== candCity) continue;
      const knownAddress = normalizeAddress(k.address);

      if (candAddress && knownAddress) {
        if (candAddress !== knownAddress) continue; // different address, same city — legitimate separate location
        matches.push({
          index,
          listingId: k.listingId,
          listingTitle: k.listingTitle,
          listingState: k.listingState,
          listingCounty: k.listingCounty,
          matchedCity: k.city,
          matchedAddress: k.address,
          matchType: k.type,
          confidence: "address",
        });
      } else {
        matches.push({
          index,
          listingId: k.listingId,
          listingTitle: k.listingTitle,
          listingState: k.listingState,
          listingCounty: k.listingCounty,
          matchedCity: k.city,
          matchedAddress: k.address,
          matchType: k.type,
          confidence: "city_only",
        });
      }
      break;
    }
  });

  return matches;
}
