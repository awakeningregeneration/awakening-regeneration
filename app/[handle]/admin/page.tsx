import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { getSeederSessionFromCookieValue } from "@/app/lib/seederAuth";
import AdminClient from "./AdminClient";

/**
 * Admin page at /[handle]/admin.
 * Three-gate auth: session → handle match → admin email match. No
 * session at all redirects to login (so bookmarking this page just
 * works once logged in); a handle or email mismatch still 404s —
 * this page doesn't reveal its existence to anyone else.
 *
 * Fetches all seeders and placement counts for the admin list view.
 */

const ADMIN_SEEDER_EMAIL = process.env.ADMIN_SEEDER_EMAIL;

export default async function AdminPage({
  params,
}: {
  params: Promise<{ handle: string }>;
}) {
  const { handle } = await params;

  // ── Gate 1: session cookie ──
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get("cc_seeder_session")?.value;
  const session = getSeederSessionFromCookieValue(sessionCookie);

  if (!session) redirect(`/${handle}/login?next=${encodeURIComponent(`/${handle}/admin`)}`);

  // ── Gate 2: handle match ──
  if (session.handle !== handle) notFound();

  // ── Gate 3: admin email match ──
  const { data: adminSeeder } = await supabaseAdmin
    .from("seeders")
    .select("email")
    .eq("id", session.seeder_id)
    .single();

  if (!adminSeeder) notFound();
  if (!ADMIN_SEEDER_EMAIL || adminSeeder.email !== ADMIN_SEEDER_EMAIL)
    notFound();

  // ── Fetch all seeders ──
  const { data: allSeeders } = await supabaseAdmin
    .from("seeders")
    .select(
      "id, name, email, url_handle, referral_code, active, created_at, welcomed_at, orientation_completed_at"
    )
    .order("created_at", { ascending: false });

  const seeders = allSeeders || [];

  // ── Fetch all placements with details, grouped by seeder ──
  const { data: placementRows } = await supabaseAdmin
    .from("listings")
    .select("id, title, county, created_at, outreach_status, steward_id, placed_by_seeder_id")
    .eq("source", "seeder_placed")
    .not("placed_by_seeder_id", "is", null)
    .order("created_at", { ascending: false });

  const placementCounts: Record<string, number> = {};
  const placementDetails: Record<string, NonNullable<typeof placementRows>> = {};
  for (const row of placementRows || []) {
    const id = row.placed_by_seeder_id as string;
    placementCounts[id] = (placementCounts[id] || 0) + 1;
    if (!placementDetails[id]) placementDetails[id] = [];
    placementDetails[id].push(row);
  }

  return (
    <AdminClient
      handle={handle}
      seeders={seeders}
      placementCounts={placementCounts}
      placementDetails={placementDetails}
    />
  );
}
