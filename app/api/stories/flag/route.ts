import { NextRequest, NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getClientIp, hashIp, createRateLimiter } from "@/app/lib/rateLimit";

// Must stay in sync with FLAG_REASON_OPTIONS in app/stories/StoriesPageClient.tsx.
const VALID_REASONS = [
  "Spam or promotional",
  "Not about this place",
  "Harmful or inappropriate",
  "Other",
];

const MAX_DETAILS_LENGTH = 500;

// 10 flag submissions per hour per visitor — matches the listings route.
const isRateLimited = createRateLimiter(60 * 60 * 1000, 10);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    const storyId = body.storyId;
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    const details =
      typeof body.details === "string" ? body.details.trim().slice(0, MAX_DETAILS_LENGTH) : "";

    if (!storyId) {
      return NextResponse.json({ error: "Missing storyId." }, { status: 400 });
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

    const { data, error } = await supabaseAdmin.rpc("flag_story", {
      p_story_id: storyId,
      p_ip_hash: ipHash,
      p_reason: reason,
      p_details: details,
    });

    if (error) {
      console.error("Flag story error:", error);
      return NextResponse.json({ error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      result: data,
    });
  } catch (error) {
    console.error("POST /api/stories/flag error:", error);

    return NextResponse.json(
      { error: "Failed to flag story." },
      { status: 500 }
    );
  }
}
