import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

const supabase = createClient(supabaseUrl, supabaseAnonKey);

// Fresh count, but shared across visitors within a short cache window
// (see below) rather than hitting the database unconditionally — this
// route handler still runs per-request (not statically optimized at
// build time), it's the outgoing Cache-Control header, not this
// directive, that now lets Netlify's CDN edge serve repeated polls
// from cache. SUSTAINABLE_GROWTH_ARCHITECTURE.md §3.2: a modest delay
// is explicitly acceptable for this counter, so every open tab no
// longer needs to independently hit Supabase every 60 seconds.
export const dynamic = "force-dynamic";

// GET — count-only, same filter as /api/listings ("published/visible").
//
// Backward-compatible by design across the Phase B deploy transition
// (docs/PHASE_B_DEPLOYMENT_CHECKLIST.md §1/§4): app code deploys before
// the migration that creates get_active_listings_count(), so this tries
// the new RPC first and falls back to the pre-Phase-B direct anon count
// if the RPC doesn't exist yet. The fallback stops working the moment
// the migration's REVOKE SELECT actually lands — but by then the RPC
// above it will have started working, so the counter is never without
// a working path on either side of the migration, regardless of which
// of the two deploy steps has happened yet. Once the migration has
// been applied in every environment for a while, the fallback and this
// comment can be deleted — it exists only to cover the transition.
export async function GET() {
  const { data: count, error } = await supabase.rpc("get_active_listings_count");

  if (!error) {
    return NextResponse.json(
      { count: count ?? 0 },
      { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
    );
  }

  const { count: legacyCount, error: legacyError } = await supabase
    .from("listings")
    .select("*", { count: "exact", head: true })
    .eq("status", "active");

  if (legacyError) {
    // Both paths failed — the RPC error is the more informative one
    // once the migration has landed (the legacy path's "permission
    // denied" would otherwise mask it).
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(
    { count: legacyCount ?? 0 },
    { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } },
  );
}
