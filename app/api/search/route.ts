import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const dynamic = "force-dynamic";

const MAX_QUERY_LENGTH = 100;
const MAX_RESULTS = 25;

// GET /api/search?q=
//
// Small, dedicated search (docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md §4.3)
// — independent of the map's current viewport, zoom, or whether any
// region has been loaded this session. Does not depend on the
// illumination mechanism; safe to call regardless of the feature
// flag's state.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const q = (searchParams.get("q") ?? "").trim().slice(0, MAX_QUERY_LENGTH);

  if (q.length < 2) {
    return NextResponse.json({ results: [] });
  }

  const { data, error } = await supabase.rpc("search_listings", {
    q,
    max_results: MAX_RESULTS,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(
    { results: data ?? [] },
    { headers: { "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60" } }
  );
}
