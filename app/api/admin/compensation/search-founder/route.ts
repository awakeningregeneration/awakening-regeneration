/**
 * GET /api/admin/compensation/search-founder?email=...
 *
 * Looks up a founder by email for the manual in-person attribution
 * flow — Ren finds someone she met who joined without a referral
 * link or claimed listing, and this confirms who they are and
 * whether they're already attributed to a seeder before she assigns
 * one. Read-only.
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";

export async function GET(req: Request) {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const { searchParams } = new URL(req.url);
  const email = (searchParams.get("email") || "").trim();
  if (!email) {
    return NextResponse.json({ error: "An email is required." }, { status: 400 });
  }

  const { data: founder, error } = await supabaseAdmin
    .from("founders")
    .select(
      "id, name, email, tier, amount, stripe_customer_id, stripe_subscription_id, subscription_status, created_at"
    )
    .ilike("email", email)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }
  if (!founder) {
    return NextResponse.json({ error: "No contribution found for that email." }, { status: 404 });
  }

  const { data: existingReferrals } = await supabaseAdmin
    .from("seeder_referrals")
    .select("id")
    .ilike("founder_email", email);

  return NextResponse.json({
    founder,
    alreadyAttributed: (existingReferrals?.length ?? 0) > 0,
  });
}
