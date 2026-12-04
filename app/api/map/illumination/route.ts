import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;
const supabase = createClient(supabaseUrl, supabaseAnonKey);

export const dynamic = "force-dynamic";

// GET /api/map/illumination?minLng=&minLat=&maxLng=&maxLat=&zoomBand=0|1|2
//
// The illumination layer (docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md §4.2).
// Feature-flagged client-side — see app/components/mapIlluminationConfig.ts
// — this endpoint exists and can be exercised directly regardless of
// the flag, but is not called by the production map pathway until the
// flag is turned on.
//
// zoomBand 0 (coarsest): reads the small precomputed aggregate table,
// never a live query — see the migration's §4.2(i) rationale.
// zoomBand 1 (mid): a live, GiST-indexed grid-snap cluster query,
// bounded by maxCells.
// zoomBand 2 (finest): individual points, hard-capped; if the real
// count in view exceeds the cap, the response reports `exceeded` and
// falls back to the mid-zoom cluster shape for this same viewport
// rather than silently truncating — the density fallback is
// authoritative over whatever band the client requested.
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  // `Number(null)` is 0, not NaN — a missing param must not silently
  // become a "valid" (0,0,0,0) bbox, so absence is converted to NaN
  // explicitly before the finiteness check below.
  const minLng = Number(searchParams.get("minLng") ?? NaN);
  const minLat = Number(searchParams.get("minLat") ?? NaN);
  const maxLng = Number(searchParams.get("maxLng") ?? NaN);
  const maxLat = Number(searchParams.get("maxLat") ?? NaN);
  const zoomBand = Number(searchParams.get("zoomBand") ?? "1");

  if (![minLng, minLat, maxLng, maxLat].every(Number.isFinite)) {
    return NextResponse.json({ error: "minLng, minLat, maxLng, maxLat are required." }, { status: 400 });
  }

  if (zoomBand === 0) {
    // Coarsest band: read the precomputed cache directly, filtered to
    // the requested viewport, bounded to the covered cells only — no
    // live aggregation query at all.
    const { data, error } = await supabase
      .from("illumination_coarse_cache")
      .select("cell_lng, cell_lat, cnt, dominant_category")
      .gte("cell_lng", minLng)
      .lte("cell_lng", maxLng)
      .gte("cell_lat", minLat)
      .lte("cell_lat", maxLat);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(
      { band: 0, clusters: data ?? [] },
      {
        headers: {
          "Cache-Control": "public, s-maxage=300, stale-while-revalidate=600",
          // Without this, Netlify's CDN edge ignores the query string
          // entirely by default and would serve one visitor's viewport
          // response to every other visitor regardless of theirs — a
          // correctness bug (wrong data shown), not just a missed
          // caching optimization. Confirmed against Netlify's own CDN
          // caching documentation; see the matching fix and finding on
          // app/api/listings/route.ts for the first place this was
          // caught. See docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md for the
          // separate, still-open caveat: real cross-visitor cache
          // *sharing* additionally requires the bbox params themselves
          // to be quantized to a shared grid before reaching this
          // route — raw per-pixel viewport floats from different
          // visitors will essentially never collide. This header only
          // guarantees correctness, not the sharing benefit, until
          // that's done.
          "Netlify-Vary": "query=minLng|minLat|maxLng|maxLat|zoomBand",
        },
      }
    );
  }

  if (zoomBand === 1) {
    const { data, error } = await supabase.rpc("illumination_clusters_mid", {
      min_lng: minLng,
      min_lat: minLat,
      max_lng: maxLng,
      max_lat: maxLat,
    });
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json(
      { band: 1, clusters: data ?? [] },
      {
        headers: {
          "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
          "Netlify-Vary": "query=minLng|minLat|maxLng|maxLat|zoomBand",
        },
      }
    );
  }

  // zoomBand 2: individual points with a density fallback.
  const { data, error } = await supabase.rpc("illumination_points_in_view", {
    min_lng: minLng,
    min_lat: minLat,
    max_lng: maxLng,
    max_lat: maxLat,
  });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const rows = (data ?? []) as { exceeded?: boolean }[];
  const exceeded = rows.length > 0 && rows[0].exceeded === true;

  if (exceeded) {
    // Too dense for individual points at this viewport, regardless of
    // the zoom the client requested — fall back to the mid-zoom
    // cluster shape for the same area instead of truncating silently.
    const { data: clusterData, error: clusterError } = await supabaseAdmin.rpc("illumination_clusters_mid", {
      min_lng: minLng,
      min_lat: minLat,
      max_lng: maxLng,
      max_lat: maxLat,
    });
    if (clusterError) return NextResponse.json({ error: clusterError.message }, { status: 500 });
    return NextResponse.json(
      { band: 1, fallbackFrom: 2, clusters: clusterData ?? [] },
      {
        headers: {
          "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
          "Netlify-Vary": "query=minLng|minLat|maxLng|maxLat|zoomBand",
        },
      }
    );
  }

  return NextResponse.json(
    { band: 2, points: rows },
    {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
        "Netlify-Vary": "query=minLng|minLat|maxLng|maxLat|zoomBand",
      },
    }
  );
}
