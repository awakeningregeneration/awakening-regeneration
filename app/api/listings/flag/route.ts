import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getClientIp, hashIp, createRateLimiter } from "@/app/lib/rateLimit";

// Must stay in sync with FLAG_REASON_OPTIONS in app/components/MapClient.tsx.
const VALID_REASONS = [
  "Incorrect information",
  "Closed or no longer active",
  "Promotional / spam",
  "Misleading category or description",
  "Harmful or inappropriate",
  "Other",
];

const MAX_DETAILS_LENGTH = 500;

// 10 flag submissions per hour per visitor — a human-scale deterrent
// against scripted abuse, not a hard guarantee (in-memory, resets on
// redeploy). Matches the pattern in app/lib/rateLimit.ts.
const isRateLimited = createRateLimiter(60 * 60 * 1000, 10);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const listingId = body.listingId;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const details =
      typeof body.details === "string" ? body.details.trim().slice(0, MAX_DETAILS_LENGTH) : "";

    if (!listingId) {
      return NextResponse.json({ error: "Missing listingId." }, { status: 400 });
    }

    if (!VALID_REASONS.includes(reason)) {
      return NextResponse.json({ error: "Invalid reason." }, { status: 400 });
    }

    // Visitor identification: the real connection IP, as seen by this
    // server — never a client-supplied value. Only ever used, hashed,
    // for same-visitor deduplication; never stored or logged in the
    // clear.
    const ip = getClientIp(req);
    const ipHash = hashIp(ip);

    if (isRateLimited(ipHash)) {
      return NextResponse.json(
        { error: "Too many flags submitted. Please try again later." },
        { status: 429 }
      );
    }

    const { data, error } = await supabaseAdmin.rpc("flag_listing", {
      p_listing_id: listingId,
      p_ip_hash: ipHash,
      p_reason: reason,
      p_details: details,
    });

    if (error) {
      console.error("Flag listing error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      result: data,
    });
  } catch (error) {
    console.error("POST /api/listings/flag error:", error);

    return NextResponse.json(
      { error: "Failed to flag listing." },
      { status: 500 }
    );
  }
}
