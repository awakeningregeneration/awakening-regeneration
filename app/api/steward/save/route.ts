import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { isDomainMatch } from "@/app/lib/domainMatch";
import { normalizeState, normalizeCounty, normalizeCity } from "@/app/lib/normalize";
import { generateVerificationToken } from "@/app/lib/stewardshipTokens";
import { sendStewardVerificationEmail } from "@/app/lib/emails/stewardVerification";
import { prepareLocationSync, applyLocationSync, type LocationSyncPlan } from "@/app/lib/resolveLocationCoordinates";
import { resolvePrimaryAddressChange, GeocodeStateMismatchError } from "@/app/lib/geocodePrimaryAddress";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const listingId = body.listing_id;

    if (!listingId) {
      return NextResponse.json(
        { error: "Missing listing_id." },
        { status: 400 }
      );
    }

    // ── Validate session cookie ──────────────────────────────
    const cookieName = `steward_session_${listingId}`;
    const cookieHeader = request.headers.get("cookie") || "";
    const cookies = Object.fromEntries(
      cookieHeader.split(";").map((c) => {
        const [k, ...v] = c.trim().split("=");
        return [k, v.join("=")];
      })
    );
    const token = cookies[cookieName];

    if (!token) {
      return NextResponse.json(
        { error: "No valid steward session." },
        { status: 403 }
      );
    }

    const { data: session } = await supabaseAdmin
      .from("steward_edit_sessions")
      .select("*")
      .eq("session_token", token)
      .eq("listing_id", listingId)
      .maybeSingle();

    if (
      !session ||
      new Date(session.token_expires_at).getTime() < Date.now()
    ) {
      return NextResponse.json(
        { error: "Session expired. Please request a new edit link." },
        { status: 403 }
      );
    }

    // ── Fetch current row for geocoding-change comparison ─────
    const { data: currentListing } = await supabaseAdmin
      .from("listings")
      .select("address, city, state, county, lat, lng")
      .eq("id", listingId)
      .single();

    if (!currentListing) {
      return NextResponse.json(
        { error: "Listing not found." },
        { status: 404 }
      );
    }

    // ── Update listing fields directly ───────────────────────
    const listingUpdate: Record<string, unknown> = {};
    const fields = [
      "title",
      "description",
      "website",
      "address",
      "city",
      "state",
      "county",
    ] as const;

    for (const f of fields) {
      if (body[f] !== undefined) {
        if (f === "city") {
          listingUpdate[f] = normalizeCity(body[f]) || null;
        } else if (f === "state") {
          listingUpdate[f] = normalizeState(body[f]) || null;
        } else if (f === "county") {
          listingUpdate[f] = normalizeCounty(body[f]) || null;
        } else {
          listingUpdate[f] = typeof body[f] === "string" ? body[f].trim() : body[f];
        }
      }
    }

    if (body.category !== undefined) {
      listingUpdate.category = Array.isArray(body.category)
        ? body.category.filter((c: unknown) => typeof c === "string" && (c as string).trim()).slice(0, 5)
        : [];
    }

    if (body.practices !== undefined) {
      listingUpdate.practices = Array.isArray(body.practices)
        ? body.practices.filter((p: unknown) => typeof p === "string" && p.trim())
        : [];
    }

    // ── Resolve primary-address geocoding before any mutation ──
    // Partial payloads are merged with the stored row first, so
    // comparison and geocoding always see the complete address, never
    // just whatever subset this request happened to touch.
    const mergedAddress = body.address !== undefined ? body.address : currentListing.address;
    const mergedCity = body.city !== undefined ? body.city : currentListing.city;
    const mergedState = body.state !== undefined ? body.state : currentListing.state;
    const mergedZip = typeof body.zip === "string" ? body.zip : "";

    let geocodeResult;
    try {
      geocodeResult = await resolvePrimaryAddressChange(
        { address: currentListing.address, city: currentListing.city, state: currentListing.state, zip: "" },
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
      listingUpdate.lat = geocodeResult.lat;
      listingUpdate.lng = geocodeResult.lng;
      if (geocodeResult.countyReliable) {
        // Address changed and geocoding verified a county — this
        // overrides any raw county text submitted in the same request,
        // since county accuracy depends on the verified address match.
        listingUpdate.county = normalizeCounty(geocodeResult.county) || null;
      }
      // If not reliable: leave `listingUpdate.county` exactly as the
      // normal per-field logic above already set it (from body.county
      // if submitted, otherwise untouched) — never fabricate a county
      // from an unreliable geocode, and never erase an existing one.
    }

    // ── Resolve secondary-location geocoding before any mutation ──
    // Unlike the apply phase below, a resolve-phase failure here
    // aborts the entire request — including the primary address write
    // below, which hasn't happened yet. A geocode failure for one part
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

    if (Object.keys(listingUpdate).length > 0) {
      const { error: updateErr } = await supabaseAdmin
        .from("listings")
        .update(listingUpdate)
        .eq("id", listingId);

      if (updateErr) {
        return NextResponse.json(
          { error: updateErr.message },
          { status: 500 }
        );
      }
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

    // ── Handle stewardship field changes ─────────────────────
    const newStewardEmail = body.steward_email?.trim();
    const newDisplayName = body.steward_display_name?.trim() ?? null;
    let handoffPending = false;

    if (newStewardEmail || newDisplayName !== undefined) {
      const { data: steward } = await supabaseAdmin
        .from("stewards")
        .select("*")
        .eq("id", session.steward_id)
        .single();

      if (steward) {
        const emailChanged =
          newStewardEmail &&
          newStewardEmail.toLowerCase() !== steward.email.toLowerCase();

        if (!emailChanged) {
          // Just display name change — update directly
          if (newDisplayName !== undefined) {
            await supabaseAdmin
              .from("stewards")
              .update({ display_name: newDisplayName || null })
              .eq("id", steward.id);
          }
        } else {
          // Email changed — determine if domain match or handoff
          const listingWebsite = listingUpdate.website as string | undefined ??
            (await supabaseAdmin.from("listings").select("website").eq("id", listingId).single()).data?.website;

          if (isDomainMatch(newStewardEmail, listingWebsite || null)) {
            // Domain match: update steward email directly
            await supabaseAdmin
              .from("stewards")
              .update({
                email: newStewardEmail,
                display_name: newDisplayName || steward.display_name,
              })
              .eq("id", steward.id);

            await supabaseAdmin
              .from("listings")
              .update({ steward_email: newStewardEmail })
              .eq("id", listingId);
          } else {
            // Declaration path: create pending new steward, keep current active
            const { data: newSteward } = await supabaseAdmin
              .from("stewards")
              .insert([
                {
                  listing_id: listingId,
                  email: newStewardEmail,
                  display_name: newDisplayName || null,
                  verification_path: "declaration",
                  status: "pending",
                },
              ])
              .select()
              .single();

            if (newSteward) {
              const vToken = generateVerificationToken();
              await supabaseAdmin.from("stewardship_claims").insert([
                {
                  steward_id: newSteward.id,
                  verification_token: vToken,
                  token_expires_at: new Date(
                    Date.now() + 24 * 60 * 60 * 1000
                  ).toISOString(),
                },
              ]);

              const listingName =
                (listingUpdate.title as string) ||
                (
                  await supabaseAdmin
                    .from("listings")
                    .select("title")
                    .eq("id", listingId)
                    .single()
                ).data?.title ||
                "your listing";

              await sendStewardVerificationEmail({
                toEmail: newStewardEmail,
                displayName: newDisplayName,
                listingName,
                token: vToken,
                verificationPath: "declaration",
              });

              handoffPending = true;
            }
          }
        }
      }
    }

    return NextResponse.json({
      success: true,
      handoff_pending: handoffPending,
    });
  } catch (err) {
    console.error("Steward save error:", err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to save." },
      { status: 500 }
    );
  }
}
