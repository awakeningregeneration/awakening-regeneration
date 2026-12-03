/**
 * /api/admin/community-review
 *
 * Admin-gated read + moderation for flagged/hidden listings and
 * stories. GET returns every item with an outstanding flag or a
 * hidden status, each with its outstanding (unreviewed) flags broken
 * out by reason and its full flag history (reviewed included). POST
 * resolves an item's outstanding flags via the matching
 * admin_resolve_*_flags database function — restore, dismiss, or
 * retain_hidden — which marks those flags reviewed and resets the
 * item's live counter in one transaction. See
 * docs/PROJECT_GUIDE.md §4.1c.
 *
 * Three-gate admin auth on every method, matching the rest of
 * /api/admin/*.
 */

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSessionFromCookieValue } from "@/app/lib/seederAuth";

const ADMIN_SEEDER_EMAIL = process.env.ADMIN_SEEDER_EMAIL;

async function requireAdmin(): Promise<
  { error: NextResponse } | { ok: true; handle: string }
> {
  const cookieStore = await cookies();
  const session = getSeederSessionFromCookieValue(
    cookieStore.get("cc_seeder_session")?.value
  );
  if (!session)
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  const { data: seeder } = await supabaseAdmin
    .from("seeders")
    .select("email")
    .eq("id", session.seeder_id)
    .single();
  if (!seeder)
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  if (!ADMIN_SEEDER_EMAIL || seeder.email !== ADMIN_SEEDER_EMAIL)
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };

  return { ok: true, handle: session.handle };
}

type FlagRow = {
  id: number;
  listing_id?: string;
  story_id?: string;
  reason: string;
  details: string | null;
  created_at: string;
  reviewed_at: string | null;
  reviewed_by: string | null;
};

function summarize(itemId: string, flags: FlagRow[]) {
  const forItem = flags.filter((f) => (f.listing_id ?? f.story_id) === itemId);
  const outstanding = forItem.filter((f) => !f.reviewed_at);
  const reasonCounts: Record<string, number> = {};
  for (const f of outstanding) {
    reasonCounts[f.reason] = (reasonCounts[f.reason] || 0) + 1;
  }
  return {
    outstanding_count: outstanding.length,
    reason_counts: reasonCounts,
    history: forItem
      .slice()
      .sort((a, b) => a.created_at.localeCompare(b.created_at)),
  };
}

export async function GET() {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  const { data: listings, error: listingsErr } = await supabaseAdmin
    .from("listings")
    .select("id, title, name, status, flag_count")
    .or("flag_count.gt.0,status.eq.hidden")
    .order("flag_count", { ascending: false });
  if (listingsErr) return NextResponse.json({ error: listingsErr.message }, { status: 500 });

  const { data: stories, error: storiesErr } = await supabaseAdmin
    .from("stories")
    .select("id, title, status, flag_count")
    .or("flag_count.gt.0,status.eq.hidden")
    .order("flag_count", { ascending: false });
  if (storiesErr) return NextResponse.json({ error: storiesErr.message }, { status: 500 });

  const listingIds = (listings ?? []).map((l) => l.id);
  const storyIds = (stories ?? []).map((s) => s.id);

  const { data: listingFlags, error: listingFlagsErr } = listingIds.length
    ? await supabaseAdmin.from("listing_flags").select("*").in("listing_id", listingIds)
    : { data: [] as FlagRow[], error: null };
  if (listingFlagsErr) return NextResponse.json({ error: listingFlagsErr.message }, { status: 500 });

  const { data: storyFlags, error: storyFlagsErr } = storyIds.length
    ? await supabaseAdmin.from("story_flags").select("*").in("story_id", storyIds)
    : { data: [] as FlagRow[], error: null };
  if (storyFlagsErr) return NextResponse.json({ error: storyFlagsErr.message }, { status: 500 });

  return NextResponse.json({
    listings: (listings ?? []).map((l) => ({
      ...l,
      ...summarize(l.id, listingFlags ?? []),
    })),
    stories: (stories ?? []).map((s) => ({
      ...s,
      ...summarize(s.id, storyFlags ?? []),
    })),
  });
}

export async function POST(req: Request) {
  const auth = await requireAdmin();
  if ("error" in auth) return auth.error;

  let body: { itemType?: string; itemId?: string; outcome?: string };
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const { itemType, itemId, outcome } = body;
  if (itemType !== "listing" && itemType !== "story") {
    return NextResponse.json({ error: "itemType must be 'listing' or 'story'" }, { status: 400 });
  }
  if (!itemId) {
    return NextResponse.json({ error: "itemId is required" }, { status: 400 });
  }
  if (outcome !== "restore" && outcome !== "dismiss" && outcome !== "retain_hidden") {
    return NextResponse.json(
      { error: "outcome must be 'restore', 'dismiss', or 'retain_hidden'" },
      { status: 400 }
    );
  }

  const fn = itemType === "listing" ? "admin_resolve_listing_flags" : "admin_resolve_story_flags";
  const idParam = itemType === "listing" ? "p_listing_id" : "p_story_id";

  const { data, error } = await supabaseAdmin.rpc(fn, {
    [idParam]: itemId,
    p_outcome: outcome,
    p_admin: auth.handle,
  });

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  return NextResponse.json({ success: true, result: data });
}
