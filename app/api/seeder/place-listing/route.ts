import { NextResponse } from "next/server";
import { randomBytes } from "crypto";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSession } from "@/app/lib/seederAuth";
import { toTitleCase, normalizeState, normalizeCounty, normalizeCity, normalizeName } from "@/app/lib/normalize";
import { findDuplicateLocations } from "@/app/lib/duplicateCheck";

// Server-only geocoding token — never bundled to the browser, distinct
// from NEXT_PUBLIC_MAPBOX_TOKEN which is scoped to map display only.
const mapboxToken = process.env.MAPBOX_GEOCODING_TOKEN;

// Categories and practices for seeder placement form.
// Note: these are intentionally not shared with the other submit forms
// (submit, support/submit, contributor/submit, constellation/submit).
// Each surface owns its own taxonomy because surfaces may evolve
// independently as Canary Commons grows. They happen to share identical
// values today; that's coincidence, not architectural truth.
// See GROWTH_LIST.md for the audit task on the four existing copies.
const VALID_CATEGORIES = new Set([
  "Food & Nourishment",
  "Home & Shelter",
  "Health & Wellbeing",
  "Energy & Infrastructure",
  "Land & Ecology",
  "Materials & Goods",
  "Learning & Education",
  "Travel & Movement",
  "Community & Culture",
  "Conflict Transformation & Repair",
  "Finance & Systems",
]);

const VALID_PRACTICES = new Set([
  "Organic",
  "Regenerative",
  "Permaculture",
  "Fair Trade",
  "Biodegradable",
  "Compostable",
  "Recycled Materials",
  "Upcycled Materials",
  "Low Waste",
  "Zero Waste",
  "Local",
  "Worker-Owned / Cooperative",
  "Community Owned",
  "Renewable Energy",
  "Educational",
  "Accessible / Sliding Scale",
  "Volunteer Run",
  "Nonprofit / Mission Driven",
  "Indigenous Led",
  "Women Led",
  "Trauma-Informed",
  "Restorative",
  "Somatic",
  "Nonviolent",
  "Peer Supported",
  "Community Led",
  "Justice-Oriented",
  "Natural Practices",
  "Non-GMO",
  "Grass-Fed",
  "Ethically Sourced/Raised",
  "Free-Range",
  "Organic Options",
]);

/**
 * Geocode via Mapbox and extract county + state from the response context.
 * Returns { lng, lat, county, geocodedState } where county and geocodedState
 * are auto-derived from Mapbox context, not user-input.
 */
async function geocodeLocation(params: {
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

export async function POST(req: Request) {
  const session = getSeederSession(req);
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let body;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
  }

  const {
    title,
    description,
    category,
    practices,
    city,
    state,
    address,
    venue_name,
    zip,
    website,
    steward_email,
    override_do_not_list,
    no_public_email,
  } = body;

  // ── Validation ──

  if (!title || typeof title !== "string" || title.trim().length < 2) {
    return NextResponse.json({ error: "Title is required (at least 2 characters)." }, { status: 400 });
  }
  if (title.trim().length > 200) {
    return NextResponse.json({ error: "Title must be 200 characters or fewer." }, { status: 400 });
  }

  if (!description || typeof description !== "string" || description.trim().length < 10) {
    return NextResponse.json({ error: "Description is required (at least 10 characters)." }, { status: 400 });
  }
  if (description.trim().length > 2000) {
    return NextResponse.json({ error: "Description must be 2000 characters or fewer." }, { status: 400 });
  }

  // Validate category array (1-5 items, each must be in VALID_CATEGORIES)
  const categoryArray = Array.isArray(category)
    ? category.filter((c: string) => VALID_CATEGORIES.has(c)).slice(0, 5)
    : typeof category === "string" && VALID_CATEGORIES.has(category)
      ? [category]
      : [];

  if (categoryArray.length === 0) {
    return NextResponse.json({ error: "Please select at least one valid category." }, { status: 400 });
  }

  if (
    !Array.isArray(practices) ||
    practices.length === 0 ||
    !practices.every((p: unknown) => typeof p === "string" && VALID_PRACTICES.has(p))
  ) {
    return NextResponse.json({ error: "Please select at least one valid practice." }, { status: 400 });
  }

  if (!city || typeof city !== "string" || city.trim().length < 2) {
    return NextResponse.json({ error: "City is required." }, { status: 400 });
  }

  if (!state || typeof state !== "string" || state.trim().length < 2) {
    return NextResponse.json({ error: "State is required." }, { status: 400 });
  }

  if (website && typeof website === "string" && website.trim()) {
    try {
      new URL(website.trim().startsWith("http") ? website.trim() : `https://${website.trim()}`);
    } catch {
      return NextResponse.json({ error: "Website URL does not look valid." }, { status: 400 });
    }
  }

  if (steward_email && typeof steward_email === "string" && steward_email.trim()) {
    if (!steward_email.includes("@") || !steward_email.includes(".")) {
      return NextResponse.json({ error: "Steward email does not look valid." }, { status: 400 });
    }
  }

  // ── do_not_list check ──

  if (!override_do_not_list) {
    const normalized = normalizeName(title);
    const { data: blocked } = await supabaseAdmin
      .from("listings")
      .select("id, do_not_list_reason, do_not_list_at, title, city")
      .eq("do_not_list", true)
      .eq("normalized_name", normalized)
      .ilike("city", city.trim())
      .limit(1)
      .maybeSingle();

    if (blocked) {
      return NextResponse.json({
        requires_override: true,
        matched: {
          title: blocked.title,
          city: blocked.city,
          reason: blocked.do_not_list_reason,
          at: blocked.do_not_list_at,
        },
      });
    }
  }

  // ── Duplicate check (primary address AND every location in body.locations,
  // against both existing listings and their linked listing_locations rows)
  // — done before geocoding so a rejected duplicate never spends a paid
  // Mapbox Permanent Geocoding call. ──
  if (!override_do_not_list) {
    const candidates = [
      { city, address },
      ...(Array.isArray(body.locations)
        ? body.locations.map((loc: { city?: string; address?: string }) => ({
            city: loc.city,
            address: loc.address,
          }))
        : []),
    ];

    const dupeMatches = await findDuplicateLocations(supabaseAdmin, title, candidates);

    if (dupeMatches.length > 0) {
      const match = dupeMatches[0];
      return NextResponse.json({
        duplicate_found: true,
        matched: {
          id: match.listingId,
          title: match.listingTitle,
          city: match.matchedCity,
          state: match.listingState,
          county: match.listingCounty,
          address: match.matchedAddress,
          matchType: match.matchType,
          // Which submitted location triggered this: 0 = the primary
          // address, 1+ = that index into body.locations.
          matchedInputIndex: match.index,
        },
      });
    }
  }

  // ── Normalize and geocode (county auto-derived) ──

  const normalizedCity = normalizeCity(city);
  const normalizedState = normalizeState(state);

  let coords: { lng: number; lat: number; county: string; geocodedState: string };
  try {
    coords = await geocodeLocation({
      address: address?.trim(),
      city: normalizedCity,
      state: normalizedState,
      zip: zip?.trim(),
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Geocoding failed." },
      { status: 400 }
    );
  }

  // Validate geocoded state matches submitted state
  const normalizedSubmitted = normalizeState(state);
  const normalizedGeocoded = normalizeState(coords.geocodedState);
  if (normalizedGeocoded && normalizedGeocoded !== normalizedSubmitted) {
    return NextResponse.json(
      {
        error: `Address appears to be in ${coords.geocodedState}, not ${state}. Please double-check the street address, city, and state — or remove the street address and try again.`,
        code: "geocode_state_mismatch",
        geocodedState: coords.geocodedState,
        geocodedCounty: coords.county,
      },
      { status: 422 }
    );
  }

  const normalizedCounty = normalizeCounty(coords.county);

  // ── Generate removal token ──

  const removalToken = randomBytes(24).toString("base64url");

  // ── Insert listing ──
  // (Duplicate check now runs earlier, before geocoding — see above.)

  const { data: listing, error: insertError } = await supabaseAdmin
    .from("listings")
    .insert([
      {
        title: title.trim(),
        description: description.trim(),
        category: categoryArray,
        practices: practices.filter((p: string) => VALID_PRACTICES.has(p)),
        city: normalizedCity || null,
        state: normalizedState || null,
        county: normalizedCounty || null,
        address: [venue_name?.trim(), address?.trim()].filter(Boolean).join(", ") || null,
        website: website?.trim() || null,
        steward_email: steward_email?.trim() || null,
        lng: coords.lng,
        lat: coords.lat,
        source: "seeder_placed",
        placed_by_seeder_id: session.seeder_id,
        outreach_status: "not_started",
        do_not_list_override: override_do_not_list === true,
        no_public_email: no_public_email === true,
        removal_token: removalToken,
        status: "active",
      },
    ])
    .select()
    .single();

  if (insertError || !listing) {
    console.error("Failed to insert listing:", insertError?.message);
    return NextResponse.json(
      { error: "Failed to create listing." },
      { status: 500 }
    );
  }

  // ── Insert extra locations for multi-location listings ──
  const locationsPayload = body.locations;
  if (Array.isArray(locationsPayload) && locationsPayload.length > 1) {
    try {
      const locationInserts = await Promise.all(
        locationsPayload.map(async (loc: { address?: string; city?: string; state?: string }) => {
          const locCoords = await geocodeLocation({
            address: loc.address,
            city: loc.city,
            state: loc.state,
          });
          return {
            listing_id: listing.id,
            address: loc.address?.trim() || null,
            city: loc.city?.trim() || "",
            state: loc.state?.trim() || "",
            lat: locCoords.lat,
            lng: locCoords.lng,
          };
        })
      );
      await supabaseAdmin.from("listing_locations").insert(locationInserts);
    } catch (locErr) {
      console.error("listing_locations insert failed (non-blocking):", locErr);
    }
  }

  // ── Auto-resurface hidden seeder on new placement ──
  try {
    await supabaseAdmin
      .from("seeders")
      .update({ active: true })
      .eq("id", session.seeder_id)
      .eq("active", false);
  } catch {
    // Non-blocking — placement succeeded regardless
  }

  // ── Queue Email 1 if steward_email is provided ──
  // Enqueued, not sent inline — the hourly email-queue-worker sends it,
  // respecting Resend's daily/monthly capacity. Keeps bulk placement fast
  // and never blocked by Resend's quota. ignoreDuplicates on the
  // (listing_id, email_type) unique constraint makes this safe to call
  // more than once for the same listing.

  let emailSent = false;

  if (steward_email?.trim() && !no_public_email) {
    const { error: queueErr } = await supabaseAdmin
      .from("email_queue")
      .upsert(
        { listing_id: listing.id, email_type: "email_1" },
        { onConflict: "listing_id,email_type", ignoreDuplicates: true }
      );
    if (queueErr) {
      console.error("Failed to queue Email 1:", queueErr.message);
    } else {
      emailSent = true;
    }
  }

  return NextResponse.json({
    success: true,
    listingId: listing.id,
    businessName: title.trim(),
    emailSent,
  });
}
