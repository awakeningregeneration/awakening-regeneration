import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { isDomainMatch } from "@/app/lib/domainMatch";
import { generateVerificationToken } from "@/app/lib/stewardshipTokens";
import { sendStewardVerificationEmail } from "@/app/lib/emails/stewardVerification";
import { getClientIp, hashIp, createRateLimiter } from "@/app/lib/rateLimit";
import { randomUUID } from "crypto";

import { normalizeState, normalizeCounty, normalizeCity, normalizeName } from "@/app/lib/normalize";

// Server-only geocoding token — never bundled to the browser, distinct
// from NEXT_PUBLIC_MAPBOX_TOKEN which is scoped to map display only.
const mapboxToken = process.env.MAPBOX_GEOCODING_TOKEN!;

// Human-scale generous, machine-scale blocking: a real person adding
// several real businesses in one sitting (one every few minutes) will
// never come close to this. A script hammering the endpoint cannot
// exceed it. Seeder bulk/single placement uses its own separate,
// session-authenticated endpoints — unaffected by this limit.
const LISTINGS_RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const LISTINGS_RATE_LIMIT_MAX = 20;
const isListingsRateLimited = createRateLimiter(
  LISTINGS_RATE_LIMIT_WINDOW_MS,
  LISTINGS_RATE_LIMIT_MAX
);

// A legitimate multi-location business (franchise, same-team locations)
// realistically has a handful of locations, not hundreds. This caps the
// damage a single crafted request could do via unbounded per-location
// geocoding, without touching the normal "add a location" flow at all.
const MAX_LOCATIONS_PER_SUBMISSION = 10;

async function geocodeLocation(params: {
  address?: string;
  city?: string;
  county?: string;
  state?: string;
  zip?: string;
}): Promise<{ lng: number; lat: number; geocodedState: string }> {
  // Strip PO Box addresses before geocoding — Mapbox misinterprets box numbers
  // as street numbers and can pin to a wrong city. Geocode city+state only instead.
  const PO_BOX_RE = /\bP\.?O\.?\s*Box\b|\bPost\s+Office\s+Box\b/i;
  const safeAddress =
    params.address && PO_BOX_RE.test(params.address) ? undefined : params.address;

  const parts = [
    safeAddress?.trim(),
    params.city?.trim(),
    params.county?.trim(),
    params.state?.trim(),
    params.zip?.trim(),
    "USA",
  ].filter(Boolean);

  const query = parts.join(", ");

  if (!query) {
    throw new Error("No location information provided for geocoding.");
  }

  // Results are stored long-term (listings.lng/lat) — Mapbox's Temporary
  // Geocoding tier (the default) prohibits storing results for future use,
  // so this call must use the v6 endpoint with permanent=true.
  const url =
    `https://api.mapbox.com/search/geocode/v6/forward?` +
    `q=${encodeURIComponent(query)}&access_token=${mapboxToken}&limit=1&permanent=true`;

  const response = await fetch(url);

  if (!response.ok) {
    throw new Error("Failed to geocode location.");
  }

  const data = await response.json();

  const feature = data?.features?.[0];
  const coordinates = feature?.geometry?.coordinates;

  if (!coordinates || coordinates.length < 2) {
    throw new Error("Could not determine map coordinates.");
  }

  const [lng, lat] = coordinates;

  // Extract state from v6's named context object
  const geocodedStateName: string = feature.properties?.context?.region?.name ?? "";

  return { lng, lat, geocodedState: geocodedStateName };
}

// Public fields only — matches what the map, edit, and story-submission
// clients actually read from this endpoint. Deliberately excludes
// removal_token (a capability secret, never consumed by any public client)
// and other internal-only columns (source, placed_by_seeder_id, do_not_list*,
// normalized_name/address, outreach_started_at, last_outreach_at, created_at).
//
// Privacy cleanup (2026-12-08, SUSTAINABLE_GROWTH_ARCHITECTURE.md §3.1):
// outreach_notes, bounce_info, and manual_outreach_at are operational
// seeder-outreach fields with no public use and are never selected here
// at all — they remain available only to the authenticated seeder path
// (app/api/seeder/check-edit, which the edit page uses for the seeder's
// own placed listings) and other admin/seeder surfaces that already
// query them independently via the service-role client.
//
// steward_email IS selected here (a steward's public contact email is a
// legitimate feature when offered), but is stripped from the response
// below, per-row, whenever that listing's no_public_email is true — see
// the POST-fetch filtering after this query, not a SELECT-time omission,
// since whether to include it depends on each row's own flag.
const PUBLIC_LISTING_FIELDS =
  "id, title, description, website, address, city, state, county, " +
  "category, practices, lng, lat, focus, invitation, status, flag_count, " +
  "image_url, steward_id, steward_email, no_public_email, outreach_status, " +
  "outreach_methods";

// Foundational fix (2026-12-08, Phase A verification finding #2): this
// route never declared `dynamic = "force-dynamic"`. Confirmed live:
// `?state=Washington` and `?state=California` were both served
// Oregon's cached 511-row response.
//
// Revised 2026-12-09, against Netlify's own CDN-caching documentation
// (not assumed): `force-dynamic` on its own only stops Next.js from
// statically optimizing this route so the handler actually re-reads
// `searchParams` on every request — it does NOT change what Netlify's
// CDN edge uses as its cache key. By default, that cache key ignores
// the query string entirely, which is the real, complete explanation
// for the Oregon-for-every-state bug: every `?state=...` variant was
// landing in the same cache entry regardless of this directive.
// Varying the edge cache by `state` requires the separate
// `Netlify-Vary: query=state` response header below — both halves
// are required together; this directive alone was previously
// (incorrectly) treated as sufficient. Full write-up:
// docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md. Still unverifiable
// locally — there is no CDN layer in dev — and must be confirmed
// against a real Netlify deploy (distinct `state` values returning
// distinct, correctly-scoped data) before being trusted as fixed.
export const dynamic = "force-dynamic";

// GET /api/listings[?state=Oregon]
//
// Optional `state` query param scopes the result to one state — the
// map page passes this once it knows (from the URL, a remembered
// region, or a direct region change) which state it actually needs,
// instead of always downloading the entire active-listings table.
// Omitting it (or passing "All") preserves the original unscoped
// behavior exactly, for the one remaining case that genuinely needs
// everything: a first-time visitor with no region signal at all.
// See docs/PROJECT_GUIDE.md §4 and docs/FLIGHT-READINESS.md §3/§6 for
// the cost rationale — this was the single most consequential
// unaddressed cost lever identified there.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const stateParam = searchParams.get("state");
  const normalizedStateParam =
    stateParam && stateParam.toLowerCase() !== "all" ? normalizeState(stateParam) : null;

  // Uses the service-role client, not the anon one — paired with the
  // Phase B migration (foundational fix #1, Finding 1) that revokes
  // anon's direct SELECT on `listings` entirely (closing the
  // confirmed direct-Supabase-REST bypass of this route's own field
  // filtering — see docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md). Field
  // trimming and the no_public_email filter below are unchanged;
  // this only changes which key reads the rows in the first place.
  let query = supabaseAdmin.from("listings").select(PUBLIC_LISTING_FIELDS).eq("status", "active");
  if (normalizedStateParam) {
    query = query.eq("state", normalizedStateParam);
  }

  const { data, error } = (await query) as {
    data: Record<string, unknown>[] | null;
    error: { message: string } | null;
  };

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  // Strip steward_email server-side whenever no_public_email is set —
  // the flag must be enforced here, not left to the frontend to decide
  // whether to render it. The field was already present in every
  // response regardless of this flag before this fix; omitting it only
  // when appropriate, rather than relying on client-side rendering, is
  // the actual privacy boundary (see SUSTAINABLE_GROWTH_ARCHITECTURE.md
  // §3.1 for the finding this closes).
  const listings = (data || []).map((l) => {
    if (l.no_public_email) {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars -- destructured only to omit it
      const { steward_email, ...rest } = l;
      return rest;
    }
    return l;
  });

  // Attach location rows for multi-location listings. Fetched
  // unconditionally (not scoped to this request's listing ids) —
  // deliberately: this table is tiny (~27 rows total; multi-location
  // listings are rare) and was never the actual cost problem the
  // `state` scoping above exists to solve. Scoping it via
  // `.in("listing_id", ids)` was tried and reverted after live
  // testing found it broke on any state with more than ~200
  // listings — a few hundred UUIDs blows past PostgREST/Supabase's
  // ~16KB request-header limit, the fetch fails, and the failure
  // silently fell through to an empty map, dropping every multi-
  // location row for that state. Confirmed live: Oregon's 511 ids
  // produced a 20KB request URL and a real "Headers Overflow" error.
  // Fetching the whole (tiny) table and joining client-side, as the
  // original code did, has no such limit and no real cost either way.
  let locationsMap: Record<string, Array<{ id: string; address: string | null; city: string; state: string; county: string | null; lat: number; lng: number; label: string | null }>> = {};
  try {
    const { data: locationRows } = await supabaseAdmin
      .from("listing_locations")
      .select("id, listing_id, address, city, state, county, lat, lng, label");
    if (locationRows) {
      for (const row of locationRows) {
        if (!locationsMap[row.listing_id]) locationsMap[row.listing_id] = [];
        locationsMap[row.listing_id].push(row);
      }
    }
  } catch {
    // table not yet created — fall through with empty map
  }
  const enriched = listings.map((l: Record<string, unknown>) => ({
    ...l,
    locations: locationsMap[l.id as string] ?? [],
  }));
  return NextResponse.json(enriched, {
    headers: {
      "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
      // `force-dynamic` above only makes Next.js execute this handler
      // fresh per request — it does NOT make Netlify's CDN edge vary
      // its cache key by query string; by default that cache key
      // ignores the query string entirely (confirmed against
      // Netlify's own documentation on CDN caching, not assumed), and
      // that default is exactly what caused the original finding
      // (?state=Washington and ?state=California both served Oregon's
      // cached response). This header is the other required half of
      // that fix, scoped to just `state` (the only query param this
      // route reads) rather than the whole query string, so it never
      // fragments the cache over an incidental tracking param.
      "Netlify-Vary": "query=state",
    },
  });
}

// POST
export async function POST(req: Request) {
  const ipHash = hashIp(getClientIp(req));
  if (isListingsRateLimited(ipHash)) {
    return NextResponse.json(
      { error: "Too many submissions. Please try again later." },
      { status: 429 }
    );
  }

  try {
    const body = await req.json();

    // Cap BEFORE any geocoding is attempted — a crafted request with an
    // oversized locations array must never be able to trigger unbounded
    // paid geocoding calls. Legitimate multi-location submissions (a
    // handful of real locations) are well under this.
    if (
      Array.isArray(body.locations) &&
      body.locations.length > MAX_LOCATIONS_PER_SUBMISSION
    ) {
      return NextResponse.json(
        {
          error: `A single submission can include up to ${MAX_LOCATIONS_PER_SUBMISSION} locations.`,
        },
        { status: 400 }
      );
    }

    console.log("POST /api/listings body:", JSON.stringify({
      claim_stewardship: body.claim_stewardship,
      steward_email: body.steward_email,
      steward_display_name: body.steward_display_name,
      listing_title: body.title,
    }));

    const {
      title,
      description,
      website,
      address,
      venue_name,
      zip,
      city,
      state,
      county,
      categories,
      practices,
      image_url,
    } = body;

    const normalizedCity = normalizeCity(city);
    const normalizedState = normalizeState(state);
    const normalizedCounty = normalizeCounty(county);

    const category = Array.isArray(categories)
      ? categories.map((c: unknown) => typeof c === "string" ? c.trim() : "").filter(Boolean).slice(0, 5)
      : [];

    if (category.length === 0) {
      return NextResponse.json(
        { error: "At least one category is required." },
        { status: 400 }
      );
    }

    const cleanPractices = Array.isArray(practices)
      ? practices
          .map((p: unknown) =>
            typeof p === "string" ? p.trim() : ""
          )
          .filter(Boolean)
      : [];

    const geocodeResult = await geocodeLocation({
      address,
      city: normalizedCity,
      county: normalizedCounty,
      state: normalizedState,
      zip,
    });
    const { lng, lat } = geocodeResult;

    // Validate geocoded state matches submitted state
    const normalizedSubmittedState = normalizeState(body.state);
    const normalizedGeocodedState = normalizeState(geocodeResult.geocodedState);
    if (normalizedGeocodedState && normalizedGeocodedState !== normalizedSubmittedState) {
      return NextResponse.json(
        {
          error: `Address appears to be in ${geocodeResult.geocodedState}, not ${body.state}. Please double-check the address or remove it and rely on city/state only.`,
          code: "geocode_state_mismatch",
        },
        { status: 422 }
      );
    }

    // ── Universal block check (do_not_list_level = 'universal') ──
    // Prevents re-submission of a listing that a steward has permanently removed.
    // See OPT_OUT_LAYERS.md for the full consent model.
    if (title?.trim()) {
      const normalizedTitle = normalizeName(title);

      const { data: blocked } = await supabaseAdmin
        .from("listings")
        .select("id, title")
        .eq("do_not_list", true)
        .eq("do_not_list_level", "universal")
        .eq("do_not_list_override", false)
        .eq("normalized_name", normalizedTitle)
        .eq("state", normalizedState)
        .limit(1)
        .maybeSingle();

      if (blocked) {
        return NextResponse.json(
          { error: "UNIVERSALLY_BLOCKED", blocked_title: blocked.title },
          { status: 403 }
        );
      }

      // ── Duplicate check (active listing with same name in same city) ──
      if (!body.override_duplicate) {
        const { data: existing } = await supabaseAdmin
          .from("listings")
          .select("id, title, city, state, county")
          .eq("normalized_name", normalizedTitle)
          .ilike("city", normalizedCity)
          .eq("status", "active")
          .limit(1)
          .maybeSingle();

        if (existing) {
          return NextResponse.json({
            duplicate_found: true,
            matched: {
              id: existing.id,
              title: existing.title,
              city: existing.city,
              state: existing.state,
              county: existing.county,
            },
          });
        }
      }
    }

    // Switched from the anon client to the service-role client
    // (2026-12-08): a direct `POST /rest/v1/listings` call with just
    // the public anon key could insert a row straight into the table,
    // bypassing every check this route performs above (rate limiting,
    // geocode/state cross-validation, duplicate-location checking, the
    // "at least one category" rule) — found during a Security Advisor
    // review, confirmed live. The companion migration revokes anon's
    // and authenticated's INSERT/UPDATE/DELETE/TRUNCATE on `listings`
    // entirely; this route is the only place in the codebase that
    // still needed that grant (traced every write site first — every
    // other insert/update already used the service-role client). No
    // chained `.select()`, matching the existing pattern since
    // foundational fix #1: the id is generated here instead of left to
    // the column default, so the created row can be looked up
    // afterward without a RETURNING clause.
    const newListingId = randomUUID();
    const { error } = await supabaseAdmin.from("listings").insert([
      {
        id: newListingId,
        title: title?.trim() || "",
        description: description?.trim() || "",
        website: website?.trim() || null,
        address: [venue_name?.trim(), address?.trim()].filter(Boolean).join(", ") || null,
        city: normalizedCity || null,
        state: normalizedState || null,
        county: normalizedCounty || null,
        category,
        practices: cleanPractices,
        lng,
        lat,
        status: "active",
        ...(image_url?.trim() && { image_url: image_url.trim() }),
      },
    ]);

    if (error) {
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    const { data } = await supabaseAdmin
      .from("listings")
      .select()
      .eq("id", newListingId)
      .single();

    // ── Insert extra locations for multi-location listings ──
    const locationsPayload = body.locations;
    if (Array.isArray(locationsPayload) && locationsPayload.length > 1 && data?.id) {
      try {
        const locationInserts = await Promise.all(
          locationsPayload.map(async (loc: { address?: string; city?: string; state?: string }) => {
            const locCoords = await geocodeLocation({
              address: loc.address,
              city: loc.city,
              state: loc.state,
            });
            return {
              listing_id: data.id,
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

    // ── Stewardship claim (optional, non-blocking) ──────────
    let stewardshipClaimPending = false;

    const claimStewardship = body.claim_stewardship === true;
    const stewardEmail = body.steward_email?.trim();

    if (claimStewardship && stewardEmail && data?.id) {
      try {
        const listingWebsite = website?.trim() || null;
        const verificationPath = isDomainMatch(stewardEmail, listingWebsite)
          ? "domain_match"
          : "declaration";

        // Insert steward record (admin client — bypasses RLS)
        const { data: steward, error: stewardError } = await supabaseAdmin
          .from("stewards")
          .insert([
            {
              listing_id: data.id,
              email: stewardEmail,
              display_name: body.steward_display_name?.trim() || null,
              verification_path: verificationPath,
              status: "pending",
            },
          ])
          .select()
          .single();

        if (stewardError) throw stewardError;

        // Generate token and create claim (admin client — bypasses RLS)
        const token = generateVerificationToken();
        const tokenExpiresAt = new Date(
          Date.now() + 24 * 60 * 60 * 1000
        ).toISOString();

        const { error: claimError } = await supabaseAdmin
          .from("stewardship_claims")
          .insert([
            {
              steward_id: steward.id,
              verification_token: token,
              token_expires_at: tokenExpiresAt,
            },
          ]);

        if (claimError) throw claimError;

        // Send verification email
        await sendStewardVerificationEmail({
          toEmail: stewardEmail,
          displayName: body.steward_display_name?.trim() || null,
          listingName: title?.trim() || "your listing",
          token,
          verificationPath,
        });

        stewardshipClaimPending = true;
        console.log(
          `Stewardship claim initiated: ${stewardEmail} → listing ${data.id} (${verificationPath})`
        );
      } catch (stewardErr) {
        // Log but do NOT fail the listing creation
        console.error(
          "Stewardship setup failed (listing still created):",
          stewardErr
        );
      }
    }

    return NextResponse.json({
      ...data,
      stewardship_claim_pending: stewardshipClaimPending,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Failed to create listing",
      },
      { status: 500 }
    );
  }
}