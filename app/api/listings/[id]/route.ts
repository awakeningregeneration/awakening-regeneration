import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const dynamic = "force-dynamic";

// GET /api/listings/[id]
//
// On-demand detail — the "information" half of the illumination/
// information split (docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md §4.2/§4.3).
// Calls get_listing_detail(), which already excludes outreach_notes/
// bounce_info/manual_outreach_at from its return shape entirely and
// masks steward_email when no_public_email is set — enforced at the
// database layer, not just here, per the Phase A verification finding.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!id) {
    return NextResponse.json({ error: "Missing id." }, { status: 400 });
  }

  const { data, error } = await supabase.rpc("get_listing_detail", { p_listing_id: id });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const row = Array.isArray(data) ? data[0] : data;
  if (!row) {
    return NextResponse.json({ error: "Listing not found." }, { status: 404 });
  }

  return NextResponse.json(row, {
    headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" },
  });
}
