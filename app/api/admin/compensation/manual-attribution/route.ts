/**
 * POST /api/admin/compensation/manual-attribution
 *
 * Manual correction for in-person relationships with no referral
 * link and no claimed/placed listing to match against — Ren met
 * someone, they joined, and the webhook correctly found no
 * attribution signal at all. This lets her assign a seeder after the
 * fact.
 *
 * For a one-time gift this is a direct 15% calculation. For an
 * ongoing subscription, months already elapsed are never assumed —
 * per the standing accounting rule, only a real Stripe invoice.paid
 * event counts a month. So this queries Stripe for that subscription's
 * actual paid-invoice history and records exactly that many confirmed
 * months (capped at 12), each tagged to its real invoice id in
 * seeder_referral_confirmed_invoices — so a later invoice.paid webhook
 * for the next cycle is recognized as the next month, not a repeat of
 * one already credited here.
 */

import { NextResponse } from "next/server";
import Stripe from "stripe";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { requireAdminSession } from "@/app/lib/adminGate";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-03-25.dahlia",
});

export async function POST(req: Request) {
  const session = await requireAdminSession();
  if (!session) {
    return NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  const body = await req.json().catch(() => null);
  if (!body) return NextResponse.json({ error: "Invalid request body." }, { status: 400 });

  const { founderEmail, seederId, note } = body as {
    founderEmail?: string;
    seederId?: string;
    note?: string;
  };

  if (!founderEmail || typeof founderEmail !== "string") {
    return NextResponse.json({ error: "A founder email is required." }, { status: 400 });
  }
  if (!seederId || typeof seederId !== "string") {
    return NextResponse.json({ error: "A seeder is required." }, { status: 400 });
  }

  const { data: founder, error: founderError } = await supabaseAdmin
    .from("founders")
    .select(
      "id, name, email, tier, amount, stripe_customer_id, stripe_subscription_id, subscription_status, created_at"
    )
    .ilike("email", founderEmail)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (founderError) return NextResponse.json({ error: founderError.message }, { status: 500 });
  if (!founder) return NextResponse.json({ error: "No contribution found for that email." }, { status: 404 });

  const { data: existingReferrals } = await supabaseAdmin
    .from("seeder_referrals")
    .select("id")
    .ilike("founder_email", founder.email);
  if ((existingReferrals?.length ?? 0) > 0) {
    return NextResponse.json(
      { error: "This contribution is already attributed to a seeder." },
      { status: 400 }
    );
  }

  const reviewNote =
    typeof note === "string" && note.trim()
      ? `Manually attributed (in-person): ${note.trim()}`
      : "Manually attributed (in-person) — met the referring seeder directly, no link or listing to match.";

  const amountCents = Math.round((founder.amount ?? 0) * 100);
  const today = new Date().toISOString().slice(0, 10);

  if (founder.tier === "gift") {
    const payoutAmountCents = Math.round(amountCents * 0.15);
    const { data: referralRow, error: insertError } = await supabaseAdmin
      .from("seeder_referrals")
      .insert({
        seeder_id: seederId,
        source: "in_person_manual",
        founder_email: founder.email,
        founder_name: founder.name,
        stripe_customer_id: founder.stripe_customer_id,
        month_joined: founder.created_at?.slice(0, 10) || today,
        status: "completed",
        tier: "gift",
        amount: amountCents,
        payout_amount: payoutAmountCents,
        payouts_paid: 0,
        needs_review: false,
        review_note: reviewNote,
      })
      .select("id")
      .single();

    if (insertError || !referralRow) {
      return NextResponse.json(
        { error: insertError?.message || "Failed to record attribution." },
        { status: 500 }
      );
    }
    return NextResponse.json({ success: true, id: referralRow.id, monthsConfirmed: null });
  }

  // Recurring: look up real paid-invoice history before crediting any
  // elapsed months — never assumed from time alone.
  if (!founder.stripe_subscription_id) {
    return NextResponse.json(
      { error: "This founder has no subscription on record — cannot determine months confirmed." },
      { status: 400 }
    );
  }

  let paidInvoices: Stripe.Invoice[] = [];
  try {
    const list = await stripe.invoices.list({
      subscription: founder.stripe_subscription_id,
      status: "paid",
      limit: 100,
    });
    paidInvoices = list.data.sort((a, b) => a.created - b.created);
  } catch (err) {
    console.error("Failed to list invoices for manual attribution:", err);
    return NextResponse.json({ error: "Failed to look up Stripe invoice history." }, { status: 502 });
  }

  const monthsConfirmed = Math.min(paidInvoices.length, 12);
  const status = founder.subscription_status === "active" ? "active" : "canceled";
  const invoiceIds = paidInvoices.slice(0, monthsConfirmed).map((invoice) => invoice.id);

  // The referral row and its backing confirmed-invoice rows are
  // written inside one Postgres function call so a failure partway
  // through can never leave months_confirmed set with no invoice-id
  // records to dedup future invoice.paid events against.
  const { data: referralId, error: rpcError } = await supabaseAdmin.rpc("record_manual_attribution_recurring", {
    p_seeder_id: seederId,
    p_founder_email: founder.email,
    p_founder_name: founder.name,
    p_stripe_customer_id: founder.stripe_customer_id,
    p_stripe_subscription_id: founder.stripe_subscription_id,
    p_month_joined: founder.created_at?.slice(0, 10) || today,
    p_status: status,
    p_tier: founder.tier,
    p_amount_cents: amountCents,
    p_review_note: reviewNote,
    p_invoice_ids: invoiceIds,
  });

  if (rpcError || !referralId) {
    return NextResponse.json(
      { error: rpcError?.message || "Failed to record attribution." },
      { status: 500 }
    );
  }

  return NextResponse.json({ success: true, id: referralId, monthsConfirmed });
}
