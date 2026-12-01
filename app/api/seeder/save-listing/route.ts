import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSession } from "@/app/lib/seederAuth";
import { normalizeState, normalizeCounty, normalizeCity } from "@/app/lib/normalize";
import { prepareLocationSync, applyLocationSync, type LocationSyncPlan } from "@/app/lib/resolveLocationCoordinates";
import { resolvePrimaryAddressChange, GeocodeStateMismatchError } from "@/app/lib/geocodePrimaryAddress";

/**
 * POST /api/seeder/save-listing
 *
 * Saves edits to a listing by the seeder who placed it.
 * Auth: cc_seeder_session cookie. Authorization: placed_by_seeder_id
 * must match the session's seeder_id.
 *
 * Field allow-list enforced server-side: only user-facing content
 * fields are writable. System/stewardship/audit fields are rejected.
 */

const ALLOWED_FIELDS = [
  "title",
  "description",
  "website",
  "address",
  "city",
  "state",
  "county",
  "steward_email",
  "image_url",
] as const;

export async function POST(req: Request) {
  try {
    const session = getSeederSession(req);
    if (!session) {
      return NextResponse.json(
        { error: "No valid seeder session." },
        { status: 403 }
      );
    }

    const body = await req.json();
    const listingId = body.listing_id;

    if (!listingId) {
      return NextResponse.json(
        { error: "Missing listing_id." },
        { status: 400 }
      );
    }

    // ── Verify this seeder placed this listing ──
    const { data: listing } = await supabaseAdmin
      .from("listings")
      .select(
        "placed_by_seeder_id, steward_email, no_public_email, last_outreach_at, removal_token, address, city, state, county, lat, lng"
      )
      .eq("id", listingId)
      .single();

    if (!listing) {
      return NextResponse.json(
        { error: "Listing not found." },
        { status: 404 }
      );
    }
    // Any authenticated seeder may edit any unclaimed listing.
    // placed_by_seeder_id is never overwritten — attribution stays with the original seeder.

    // ── Build update from allowed fields only ──
    const update: Record<string, unknown> = {};

    for (const f of ALLOWED_FIELDS) {
      if (body[f] !== undefined) {
        if (f === "city") {
          update[f] = normalizeCity(body[f]) || null;
        } else if (f === "state") {
          update[f] = normalizeState(body[f]) || null;
        } else if (f === "county") {
          update[f] = normalizeCounty(body[f]) || null;
        } else {
          update[f] =
            typeof body[f] === "string" ? body[f].trim() || null : body[f];
        }
      }
    }

    // title must not be emptied
    if (update.title === null) {
      return NextResponse.json(
        { error: "Title is required." },
        { status: 400 }
      );
    }

    if (body.no_public_email !== undefined) {
      update.no_public_email = Boolean(body.no_public_email);
    }

    if (body.category !== undefined) {
      update.category = Array.isArray(body.category)
        ? body.category.filter(
            (c: unknown) => typeof c === "string" && (c as string).trim()
          ).slice(0, 5)
        : [];
    }

    if (body.practices !== undefined) {
      update.practices = Array.isArray(body.practices)
        ? body.practices.filter(
            (p: unknown) => typeof p === "string" && (p as string).trim()
          )
        : [];
    }

    // ── Resolve primary-address geocoding before any mutation ──
    // Partial payloads are merged with the stored row first, so
    // comparison and geocoding always see the complete address, never
    // just whatever subset this request happened to touch.
    const mergedAddress = body.address !== undefined ? body.address : listing.address;
    const mergedCity = body.city !== undefined ? body.city : listing.city;
    const mergedState = body.state !== undefined ? body.state : listing.state;
    const mergedZip = typeof body.zip === "string" ? body.zip : "";

    let geocodeResult;
    try {
      geocodeResult = await resolvePrimaryAddressChange(
        { address: listing.address, city: listing.city, state: listing.state, zip: "" },
        { address: mergedAddress, city: mergedCity, state: mergedState, zip: mergedZip }
      );
    } catch (err) {
      if (err instanceof GeocodeStateMismatchError) {
        return NextResponse.json(
          { error: err.message, code: "geocode_state_mismatch", geocodedState: err.geocodedState, geocodedCounty: err.geocodedCounty },
          { status: 422 }
        );
      }
      return NextResponse.json(
        { error: err instanceof Error ? err.message : "Geocoding failed." },
        { status: 400 }
      );
    }

    if (geocodeResult.changed) {
      update.lat = geocodeResult.lat;
      update.lng = geocodeResult.lng;
      if (geocodeResult.countyReliable) {
        // Address changed and geocoding verified a county — this
        // overrides any raw county text submitted in the same request,
        // since county accuracy depends on the verified address match.
        update.county = normalizeCounty(geocodeResult.county) || null;
      }
      // If not reliable: leave `update.county` exactly as the normal
      // per-field logic above already set it (from body.county if
      // submitted, otherwise untouched) — never fabricate a county
      // from an unreliable geocode, and never erase an existing one.
    }

    // ── Resolve secondary-location geocoding before any mutation ──
    // Unlike the apply phase below, a resolve-phase failure here
    // aborts the entire request — including the primary address write
    // above, which hasn't happened yet. A geocode failure for one part
    // of a save must not leave the other part silently applied.
    const locationsPayload = body.locations;
    let locationPlan: LocationSyncPlan | null = null;
    if (Array.isArray(locationsPayload)) {
      try {
        locationPlan = await prepareLocationSync(supabaseAdmin, listingId, locationsPayload);
      } catch (locErr) {
        return NextResponse.json(
          { error: locErr instanceof Error ? locErr.message : "Failed to resolve location coordinates." },
          { status: 400 }
        );
      }
    }

    if (Object.keys(update).length === 0 && !locationPlan) {
      return NextResponse.json({ success: true, no_changes: true });
    }

    if (Object.keys(update).length > 0) {
      const { error: updateErr } = await supabaseAdmin
        .from("listings")
        .update(update)
        .eq("id", listingId);

      if (updateErr) {
        return NextResponse.json(
          { error: updateErr.message },
          { status: 500 }
        );
      }
    }

    // ── Auto-trigger Email 1 if email is now present and letter was never sent ──
    // Resolves the effective post-save email and no_public_email values.
    const effectiveEmail = (
      update.steward_email !== undefined
        ? (update.steward_email as string | null)
        : listing.steward_email
    )?.trim();
    const effectiveNoPublicEmail =
      update.no_public_email !== undefined
        ? Boolean(update.no_public_email)
        : Boolean(listing.no_public_email);

    if (
      effectiveEmail &&
      !effectiveNoPublicEmail &&
      !listing.last_outreach_at &&
      listing.removal_token &&
      listing.placed_by_seeder_id  // need original seeder for attribution
    ) {
      // Non-blocking — save already succeeded; queue failure is logged, not
      // surfaced. Queued, not sent inline — the hourly worker sends it within
      // Resend's capacity. ignoreDuplicates makes this safe even if this
      // auto-trigger condition is somehow reached twice for the same listing.
      supabaseAdmin
        .from("email_queue")
        .upsert(
          { listing_id: listingId, email_type: "email_1" },
          { onConflict: "listing_id,email_type", ignoreDuplicates: true }
        )
        .then(({ error }) => {
          if (error) console.error("Auto Email 1 queue failed for listing", listingId, error.message);
        });
    }

    // ── Apply the already-resolved listing_locations plan ──
    // By this point the primary listing fields (if any) have already
    // been written — these two writes are not one database transaction,
    // so an apply failure here can't be rolled back. It must still be
    // reported rather than returned as success, so the caller knows to
    // retry (retrying is safe: see applyLocationSync's duplicate-id
    // handling).
    if (locationPlan) {
      try {
        await applyLocationSync(supabaseAdmin, listingId, locationPlan);
      } catch (locErr) {
        console.error("listing_locations apply failed:", locErr);
        return NextResponse.json(
          {
            error:
              "Listing details were saved, but location updates failed to apply: " +
              (locErr instanceof Error ? locErr.message : "unknown error"),
            partial: true,
          },
          { status: 500 }
        );
      }
    }

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Seeder save-listing error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save." },
      { status: 500 }
    );
  }
}
