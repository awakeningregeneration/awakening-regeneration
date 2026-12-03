/**
 * POST /api/admin/compensation/payout
 *
 * Records a manual payout to a seeder (check, cash, Venmo, etc.) —
 * ledger entry only, no payment automation or Stripe Connect. Never
 * validates against outstanding balance server-side (Ren may
 * legitimately pay in advance or in a different order) — the
 * dashboard shows the balance so she can decide; this just records
 * what happened.
 */

import { NextResponse } from "next/server";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";

export async function POST(req: Request) {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });

  const { seederId, amountCents, method, paidAt, notes } = body as {
    seederId?: string;
    amountCents?: number;
    method?: string;
    paidAt?: string;
    notes?: string;
  };

  if (!seederId || typeof seederId !== "string") {
    return NextResponse.json({ error: "A seeder is required." }, { status: 400 });
  }
  if (!amountCents || typeof amountCents !== "number" || amountCents <= 0) {
    return NextResponse.json({ error: "A positive amount is required." }, { status: 400 });
  }
  if (!method || typeof method !== "string" || !method.trim()) {
    return NextResponse.json({ error: "A payment method is required." }, { status: 400 });
  }
  if (!paidAt || typeof paidAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(paidAt)) {
    return NextResponse.json({ error: "A valid payment date is required." }, { status: 400 });
  }

  const { data, error } = await supabaseAdmin
    .from("seeder_payouts")
    .insert({
      seeder_id: seederId,
      amount_cents: Math.round(amountCents),
      method: method.trim(),
      paid_at: paidAt,
      notes: typeof notes === "string" && notes.trim() ? notes.trim() : null,
      recorded_by: session.handle,
    })
    .select("id")
    .single();

  if (error || !data) {
    return NextResponse.json({ error: error?.message || "Failed to record payout." }, { status: 500 });
  }

  return NextResponse.json({ success: true, id: data.id });
}
