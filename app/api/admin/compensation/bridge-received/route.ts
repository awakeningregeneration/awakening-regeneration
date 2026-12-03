/**
 * POST /api/admin/compensation/bridge-received
 *
 * Records that a Bridge the Commons gift was actually received — this
 * is the only point at which compensation for a Bridge gift is
 * created. An inquiry alone never generates compensation; only a
 * confirmed receipt does. If no seeder is attributed (the inquiry
 * came with no referral code, or Ren picks none), the receipt is
 * still recorded but no seeder_referrals row is created — a gift
 * with no referring seeder earns no one a payout.
 *
 * The seeder_referrals insert and the bridge_inquiries update happen
 * inside a single Postgres function call (record_bridge_gift_received)
 * so they commit or fail together — a partial write here would create
 * real compensation with no corresponding receipt record, or vice
 * versa.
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

  const { inquiryId, seederId, amountCents, receivedAt, paymentMethod } = body as {
    inquiryId?: string;
    seederId?: string | null;
    amountCents?: number;
    receivedAt?: string;
    paymentMethod?: string;
  };

  if (!inquiryId || typeof inquiryId !== "string") {
    return NextResponse.json({ error: "An inquiry is required." }, { status: 400 });
  }
  if (!amountCents || typeof amountCents !== "number" || amountCents <= 0) {
    return NextResponse.json({ error: "A positive amount is required." }, { status: 400 });
  }
  if (!receivedAt || typeof receivedAt !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(receivedAt)) {
    return NextResponse.json({ error: "A valid received date is required." }, { status: 400 });
  }
  if (!paymentMethod || typeof paymentMethod !== "string" || !paymentMethod.trim()) {
    return NextResponse.json({ error: "A payment method is required." }, { status: 400 });
  }

  const { data: seederReferralId, error } = await supabaseAdmin.rpc("record_bridge_gift_received", {
    p_inquiry_id: inquiryId,
    p_seeder_id: seederId || null,
    p_amount_cents: Math.round(amountCents),
    p_received_at: receivedAt,
    p_payment_method: paymentMethod.trim(),
  });

  if (error) {
    const status = error.message.includes("not found")
      ? 404
      : error.message.includes("already has a recorded receipt")
        ? 400
        : 500;
    return NextResponse.json({ error: error.message }, { status });
  }

  return NextResponse.json({ success: true, seederReferralId });
}
