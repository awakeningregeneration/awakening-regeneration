/**
 * Primary-listing-address geocoding, shared between listing creation
 * (app/api/seeder/place-listing/route.ts) and the two edit routes
 * (seeder/save-listing, steward/save).
 *
 * geocodeLocation below is unchanged from what creation has always
 * done — moved here verbatim so creation and both edit paths share one
 * implementation instead of diverging. Its query construction, PO Box
 * handling, county/state extraction, and Mapbox v6 call are untouched.
 */

import { normalizeAddress } from "./duplicateCheck";
import { normalizeCity, normalizeState } from "./normalize";

const mapboxToken = process.env.MAPBOX_GEOCODING_TOKEN;

export async function geocodeLocation(params: {
  address?: string;
  city?: string;
  state?: string;
  zip?: string;
}): Promise<{ lng: number; lat: number; county: string; geocodedState: string }> {
  if (!mapboxToken) {
    throw new Error("Mapbox token is not configured.");
  }

  // Strip PO Box addresses before geocoding — Mapbox misinterprets box numbers
  // as street numbers and can pin to a wrong city. Geocode city+state only instead.
  const PO_BOX_RE = /\bP\.?O\.?\s*Box\b|\bPost\s+Office\s+Box\b/i;
  const safeAddress =
    params.address && PO_BOX_RE.test(params.address) ? undefined : params.address;

  const query = [safeAddress?.trim(), params.city?.trim(), params.state?.trim(), params.zip?.trim(), "USA"]
    .filter(Boolean)
    .join(", ");
  if (!query) throw new Error("No location information provided for geocoding.");

  // Results are stored long-term (listings.lng/lat) — Mapbox's Temporary
  // Geocoding tier (the default) prohibits storing results for future use,
  // so this call must use the v6 endpoint with permanent=true.
  const url = `https://api.mapbox.com/search/geocode/v6/forward?q=${encodeURIComponent(query)}&access_token=${mapboxToken}&limit=1&permanent=true`;
  const response = await fetch(url);
  if (!response.ok) throw new Error("Failed to geocode location.");

  const data = await response.json();
  const feature = data?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;
  if (!coordinates || coordinates.length < 2) throw new Error("Could not determine map coordinates.");

  // Extract county/state from v6's named context object
  let county = feature.properties?.context?.district?.name || "";
  county = county.replace(/\s+County$/i, "").trim();

  const geocodedStateName: string = feature.properties?.context?.region?.name ?? "";

  return { lng: coordinates[0], lat: coordinates[1], county, geocodedState: geocodedStateName };
}

/** Thrown when the geocoded state doesn't match the submitted state —
 * callers should surface this distinctly (422, with the code/fields
 * below) rather than as a generic geocoding failure. */
export class GeocodeStateMismatchError extends Error {
  geocodedState: string;
  geocodedCounty: string;
  constructor(submittedState: string, geocodedState: string, geocodedCounty: string) {
    super(
      `Address appears to be in ${geocodedState}, not ${submittedState}. Please double-check the street address, city, and state — or remove the street address and try again.`
    );
    this.name = "GeocodeStateMismatchError";
    this.geocodedState = geocodedState;
    this.geocodedCounty = geocodedCounty;
  }
}

export type PrimaryAddressFields = {
  address?: string | null;
  city?: string | null;
  state?: string | null;
  /** Not persisted anywhere on `listings` (no column exists) — purely
   * a geocoding-query input for this request. Since there's no stored
   * baseline to compare against, a non-empty submitted zip always
   * counts as "changed" relative to the (always-empty) stored side. */
  zip?: string | null;
};

export type PrimaryGeocodeResolution =
  | { changed: false }
  | { changed: true; lat: number; lng: number; county: string; countyReliable: boolean };

function fieldsEqual(a: PrimaryAddressFields, b: PrimaryAddressFields): boolean {
  return (
    normalizeAddress(a.address) === normalizeAddress(b.address) &&
    normalizeCity(a.city ?? undefined) === normalizeCity(b.city ?? undefined) &&
    normalizeState(a.state ?? undefined) === normalizeState(b.state ?? undefined) &&
    (a.zip?.trim() || "") === (b.zip?.trim() || "")
  );
}

/**
 * Resolves whether a listing's primary geocoding-relevant fields
 * actually changed between `current` (what's stored) and `incoming`
 * (the full, already-merged request — every field present even when
 * the caller only submitted a subset, so a partial edit payload is
 * compared and geocoded using the complete address, never a fragment).
 *
 * Returns { changed: false } when nothing geocoding-relevant changed —
 * the caller must leave existing coordinates and county untouched and
 * make zero geocoding calls. Otherwise geocodes fresh and validates the
 * geocoded state against the submitted state, exactly as listing
 * creation already does; a mismatch throws GeocodeStateMismatchError
 * instead of returning a result, so the caller can reject the edit
 * (422) before writing anything.
 */
export async function resolvePrimaryAddressChange(
  current: PrimaryAddressFields,
  incoming: PrimaryAddressFields
): Promise<PrimaryGeocodeResolution> {
  if (fieldsEqual(current, incoming)) {
    return { changed: false };
  }

  const submittedState = incoming.state?.trim() || "";
  const coords = await geocodeLocation({
    address: incoming.address?.trim(),
    city: incoming.city?.trim(),
    state: submittedState,
    zip: incoming.zip?.trim(),
  });

  const normalizedSubmitted = normalizeState(submittedState);
  const normalizedGeocoded = normalizeState(coords.geocodedState);
  if (normalizedGeocoded && normalizedGeocoded !== normalizedSubmitted) {
    throw new GeocodeStateMismatchError(submittedState, coords.geocodedState, coords.county);
  }

  return {
    changed: true,
    lat: coords.lat,
    lng: coords.lng,
    county: coords.county,
    countyReliable: Boolean(coords.county && coords.county.trim()),
  };
}
