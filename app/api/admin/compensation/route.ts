/**
 * GET /api/admin/compensation
 *
 * The full admin compensation dashboard payload: every seeder with
 * their rolled-up compensation summary and outstanding balance, every
 * Bridge the Commons inquiry (with its resolved seeder, if any), and
 * every manual payout recorded so far. Read-only — no writes happen
 * here; see the sibling routes (payout, bridge-received,
 * manual-attribution) for the actions this dashboard triggers.
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";
import { summarizeSeederCompensation, type SeederReferralRow } from "@/app/lib/seederCompensation";

export async function GET() {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const [{ data: seeders }, { data: referrals }, { data: payouts }, { data: inquiries }] =
    await Promise.all([
      supabaseAdmin
        .from("seeders")
        .select("id, name, email, url_handle, active")
        .order("name", { ascending: true }),
      supabaseAdmin
        .from("seeder_referrals")
        .select(
          "id, seeder_id, tier, amount, payout_amount, months_confirmed, refunded_cents, needs_review, review_note, status, source, listing_id, founder_email, founder_name, created_at"
        )
        .order("created_at", { ascending: false }),
      supabaseAdmin
        .from("seeder_payouts")
        .select("id, seeder_id, amount_cents, method, paid_at, notes, recorded_by, created_at")
        .order("paid_at", { ascending: false }),
      supabaseAdmin
        .from("bridge_inquiries")
        .select(
          "id, name, email, gift_range, message, status, created_at, referral_code, seeder_id, received_amount_cents, received_at, payment_method, seeder_referral_id"
        )
        .order("created_at", { ascending: false }),
    ]);

  const referralsBySeeder: Record<string, SeederReferralRow[]> = {};
  const allReferralsBySeeder: Record<string, typeof referrals> = {};
  for (const r of referrals ?? []) {
    (referralsBySeeder[r.seeder_id] ??= []).push(r);
    (allReferralsBySeeder[r.seeder_id] ??= []).push(r);
  }

  const payoutsBySeeder: Record<string, number> = {};
  const payoutRowsBySeeder: Record<string, typeof payouts> = {};
  for (const p of payouts ?? []) {
    payoutsBySeeder[p.seeder_id] = (payoutsBySeeder[p.seeder_id] ?? 0) + p.amount_cents;
    (payoutRowsBySeeder[p.seeder_id] ??= []).push(p);
  }

  const seederSummaries = (seeders ?? []).map((seeder) => {
    const rows = referralsBySeeder[seeder.id] ?? [];
    const summary = summarizeSeederCompensation(rows);
    const paidOutCents = payoutsBySeeder[seeder.id] ?? 0;
    return {
      ...seeder,
      ...summary,
      paidOutCents,
      outstandingCents: Math.max(0, summary.confirmedEarnedCents - paidOutCents),
      referrals: allReferralsBySeeder[seeder.id] ?? [],
      payouts: payoutRowsBySeeder[seeder.id] ?? [],
    };
  });

  const seederNameById: Record<string, string> = {};
  for (const s of seeders ?? []) {
    seederNameById[s.id] = s.name || s.email;
  }

  const inquiriesWithSeederName = (inquiries ?? []).map((i) => ({
    ...i,
    seeder_name: i.seeder_id ? seederNameById[i.seeder_id] ?? null : null,
  }));

  const needsReviewRows = (referrals ?? [])
    .filter((r) => r.needs_review)
    .map((r) => ({ ...r, seeder_name: seederNameById[r.seeder_id] ?? null }));

  return NextResponse.json({
    seeders: seederSummaries,
    inquiries: inquiriesWithSeederName,
    needsReview: needsReviewRows,
  });
}
