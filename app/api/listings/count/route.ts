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

// GET — count-only, same filter as /api/listings ("published/visible"),
// but requests zero row data. Supabase returns the count via the
// response's Content-Range header (head: true), so no listing content
// is ever transferred here.
export async function GET() {
  const { count, error } = await supabase
    .from("listings")
    .select("*", { count: "exact", head: true })
    .eq("status", "active");

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  return NextResponse.json(
    { count: count ?? 0 },
    {
      headers: {
        "Cache-Control": "public, s-maxage=30, stale-while-revalidate=60",
      },
    },
  );
}
