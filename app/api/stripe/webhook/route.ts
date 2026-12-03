import { NextResponse } from "next/server";
import Stripe from "stripe";
import { supabaseAdmin } from "@/app/lib/supabaseAdmin";
import { resend, FROM_EMAIL } from "@/app/lib/resend";
import { welcomeFounderEmail } from "@/app/lib/emails/welcomeFounder";
import { oneTimeGiftConfirmationEmail } from "@/app/lib/emails/oneTimeGiftConfirmation";
import { notifyFounderJoinedEmail } from "@/app/lib/emails/notifyFounderJoined";
import { resolveAttribution, type AttributionCandidate, type AttributionSource } from "@/app/lib/seederCompensation";
import { findListingAttribution } from "@/app/lib/listingAttributionLookup";

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!, {
  apiVersion: "2026-03-25.dahlia",
});

/** Map tier string to monthly amount in cents */
const TIER_AMOUNTS: Record<string, number> = {
  tier_1: 1800,
  tier_2: 2800,
  tier_3: 4200,
};

export async function POST(request: Request) {
  const body = await request.text();
  const signature = request.headers.get("stripe-signature");

  if (!signature) {
    return NextResponse.json(
      { error: "Missing stripe-signature header." },
      { status: 400 }
    );
  }

  // --- Verify the webhook signature ---
  let event: Stripe.Event;
  try {
    event = stripe.webhooks.constructEvent(
      body,
      signature,
      process.env.STRIPE_WEBHOOK_SECRET!
    );
  } catch (err) {
    console.error(
      "Stripe webhook signature verification failed:",
      err instanceof Error ? err.message : err
    );
    return NextResponse.json(
      { error: "Invalid signature." },
      { status: 400 }
    );
  }

  // --- Idempotency: has this exact event already been processed? ---
  // Checked first, but only marked processed *after* the handler
  // succeeds (below) — so a handler that throws partway through
  // leaves the event unmarked, and Stripe's retry can safely redo the
  // work. The per-row unique constraints on seeder_referrals
  // (stripe_subscription_id, stripe_checkout_session_id) and on
  // seeder_referral_confirmed_invoices (stripe_invoice_id) make that
  // redo safe even without this check — this is an extra layer, not
  // the only one.
  const { data: alreadyProcessed } = await supabaseAdmin
    .from("stripe_webhook_events")
    .select("event_id")
    .eq("event_id", event.id)
    .maybeSingle();

  if (alreadyProcessed) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  // --- Handle event types ---
  try {
    switch (event.type) {
      case "checkout.session.completed": {
        await handleCheckoutCompleted(
          event.data.object as Stripe.Checkout.Session
        );
        break;
      }

      case "invoice.paid": {
        await handleInvoicePaid(event.data.object as Stripe.Invoice);
        break;
      }

      case "customer.subscription.deleted": {
        await handleSubscriptionDeleted(
          event.data.object as Stripe.Subscription
        );
        break;
      }

      case "charge.refunded": {
        await handleChargeRefunded(event.data.object as Stripe.Charge);
        break;
      }

      default:
        // We don't handle this event type — that's fine.
        break;
    }

    // Only mark processed once the handler above has fully succeeded.
    await supabaseAdmin
      .from("stripe_webhook_events")
      .insert({ event_id: event.id, event_type: event.type });
  } catch (err) {
    // Log the error but still return 200. The signature was valid so Stripe
    // should not retry based on status code alone — but since we never
    // marked this event processed, a manual/future retry of the same
    // event is still safe to attempt.
    console.error(
      `Stripe webhook handler error [${event.type}]:`,
      err instanceof Error ? err.message : err
    );
  }

  return NextResponse.json({ received: true });
}

/* ── Extract shipping address defensively (survives Stripe API version changes) ── */
function extractShipping(session: Stripe.Checkout.Session) {
  // Stripe Basil (2025-03-31) moved shipping to collected_information.shipping_details.
  // Cast through unknown to read whichever field exists on the current API version.
  const s = session as unknown as Record<string, unknown>;
  const collected = s.collected_information as Record<string, unknown> | undefined;
  const raw =
    (collected?.shipping_details as Record<string, unknown> | undefined) ??
    (s.shipping_details as Record<string, unknown> | undefined) ??
    null;

  if (!raw) return null;

  const address = (raw.address ?? {}) as Record<string, string | null>;
  return {
    shipping_name: (raw.name as string) || null,
    shipping_address_line1: address.line1 || null,
    shipping_address_line2: address.line2 || null,
    shipping_city: address.city || null,
    shipping_state: address.state || null,
    shipping_postal_code: address.postal_code || null,
    shipping_country: address.country || null,
  };
}

/**
 * Resolves every attribution signal available for a contribution
 * (referral code + listing-conversion email match) into at most one
 * seeder_referrals row, or two rows flagged needs_review when they
 * name different seeders. Never resolves a conflict automatically —
 * disputed rows never get months_confirmed/confirmed-invoice entries,
 * so they cannot become payable before Ren reviews them.
 */
async function resolveAttributionCandidates(
  referralCode: string,
  founderEmail: string
): Promise<{ candidates: AttributionCandidate[]; listingIdBySeeder: Record<string, string> }> {
  const candidates: AttributionCandidate[] = [];
  const listingIdBySeeder: Record<string, string> = {};

  if (referralCode) {
    const { data: seeder } = await supabaseAdmin
      .from("seeders")
      .select("id, active")
      .ilike("referral_code", referralCode)
      .maybeSingle();
    if (seeder?.active) {
      candidates.push({ seederId: seeder.id, source: "referral_link" });
    }
  }

  if (founderEmail) {
    const listingMatch = await findListingAttribution(supabaseAdmin, founderEmail);
    if (listingMatch) {
      candidates.push({ seederId: listingMatch.seederId, source: "listing_conversion" });
      listingIdBySeeder[listingMatch.seederId] = listingMatch.listingId;
    }
  }

  return { candidates, listingIdBySeeder };
}

// ─────────────────────────────────────────────────────────────
// checkout.session.completed
// ─────────────────────────────────────────────────────────────

async function handleCheckoutCompleted(session: Stripe.Checkout.Session) {
  // ── Fork on session mode: one-time gift vs subscription ──
  if (session.mode === "payment") {
    await handleOneTimeGift(session);
    return;
  }

  // ── SUBSCRIPTION PATH ──
  const email =
    session.customer_details?.email || session.customer_email || "";
  const name = session.customer_details?.name || "";
  const tier = (session.metadata?.tier as string) || "";
  const referralCode = (session.metadata?.referral_code as string) || "";
  const wantsMail = session.metadata?.wants_mail !== "false";
  const stripeCustomerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id || "";
  const stripeSubscriptionId =
    typeof session.subscription === "string"
      ? session.subscription
      : session.subscription?.id || "";

  const amountCents = TIER_AMOUNTS[tier] || 0;
  // The founders table stores amount in whole dollars (matching existing schema)
  const amountDollars = Math.round(amountCents / 100);

  const shipping = extractShipping(session);

  // --- Insert founder row ---
  const { error: founderError } = await supabaseAdmin
    .from("founders")
    .insert([
      {
        name,
        email,
        tier,
        amount: amountDollars,
        stripe_customer_id: stripeCustomerId,
        stripe_subscription_id: stripeSubscriptionId,
        subscription_status: "active",
        referral_code: referralCode || null,
        referred_by: null,
        status: "active",
        city: null,
        state: null,
        why: null,
        wants_physical_mail: wantsMail,
        ...(shipping ?? {}),
      },
    ]);

  if (founderError) {
    console.error("Failed to insert founder:", founderError.message);
    // Don't throw — we still want to attempt the seeder link below.
    // But skip the welcome email since the founder record didn't save.
  } else {
    console.log(`Founder created: ${email} (${tier})`);
  }

  // --- Resolve and record seeder attribution (referral + listing) ---
  const { candidates, listingIdBySeeder } = await resolveAttributionCandidates(referralCode, email);
  const resolution = resolveAttribution(candidates);

  if (resolution.kind === "resolved") {
    await createSeederReferralForSubscription({
      seederId: resolution.seederId,
      source: resolution.source,
      listingId: resolution.source === "listing_conversion" ? listingIdBySeeder[resolution.seederId] : null,
      founderEmail: email,
      founderName: name,
      stripeCustomerId,
      stripeSubscriptionId,
      stripeCheckoutSessionId: session.id,
      tier,
      amountCents,
      needsReview: false,
      reviewNote: null,
    });
  } else if (resolution.kind === "conflict") {
    console.warn(
      `Attribution conflict for ${email}: referral/listing point to different seeders — both recorded, flagged for review.`
    );
    for (const candidate of resolution.candidates) {
      await createSeederReferralForSubscription({
        seederId: candidate.seederId,
        source: candidate.source,
        listingId: candidate.source === "listing_conversion" ? listingIdBySeeder[candidate.seederId] : null,
        founderEmail: email,
        founderName: name,
        stripeCustomerId,
        stripeSubscriptionId,
        stripeCheckoutSessionId: session.id,
        tier,
        amountCents,
        needsReview: true,
        reviewNote: "Referral link and seeded-listing conversion point to different seeders for the same contribution.",
      });
    }
  }

  // --- Send welcome email (only if founder insert succeeded) ---
  if (!founderError && email) {
    try {
      const {
        subject,
        html: emailHtml,
        text: emailText,
      } = welcomeFounderEmail({
        name: name || undefined,
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: email,
        subject,
        html: emailHtml,
        text: emailText,
      });

      console.log(`Welcome email sent to ${email}`);
    } catch (emailErr) {
      console.error("Welcome email failed to send:", emailErr, { email });
    }

    // --- Send internal notification to Ren ---
    try {
      const notification = notifyFounderJoinedEmail({
        name: name || "",
        email,
        tier,
        amount: amountDollars,
        referralCode: referralCode || null,
        isSubscription: !!tier && tier !== "custom",
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: "founder@canarycommons.org",
        subject: notification.subject,
        html: notification.html,
        text: notification.text,
      });

      console.log(`Founder notification sent to founder@canarycommons.org`);
    } catch (notifyErr) {
      console.error("Founder notification email failed:", notifyErr);
    }
  }
}

async function createSeederReferralForSubscription(params: {
  seederId: string;
  source: AttributionSource;
  listingId: string | null;
  founderEmail: string;
  founderName: string;
  stripeCustomerId: string;
  stripeSubscriptionId: string;
  stripeCheckoutSessionId: string;
  tier: string;
  amountCents: number;
  needsReview: boolean;
  reviewNote: string | null;
}) {
  const {
    seederId,
    source,
    listingId,
    founderEmail,
    founderName,
    stripeCustomerId,
    stripeSubscriptionId,
    stripeCheckoutSessionId,
    tier,
    amountCents,
    needsReview,
    reviewNote,
  } = params;

  // 25% payout in cents
  const payoutAmountCents = Math.round(amountCents * 0.25);
  const today = new Date().toISOString().slice(0, 10); // YYYY-MM-DD

  const { data: referralRow, error: referralError } = await supabaseAdmin
    .from("seeder_referrals")
    .insert([
      {
        seeder_id: seederId,
        source,
        listing_id: listingId,
        founder_email: founderEmail,
        founder_name: founderName,
        stripe_customer_id: stripeCustomerId,
        stripe_subscription_id: stripeSubscriptionId || null,
        stripe_checkout_session_id: stripeCheckoutSessionId || null,
        month_joined: today,
        status: "active",
        tier,
        amount: amountCents,
        payout_amount: payoutAmountCents,
        payouts_paid: 0,
        // The first invoice is paid by the time checkout completes —
        // that's month 1, confirmed immediately. Disputed rows start
        // at 0: nothing is payable until the conflict is resolved.
        months_confirmed: needsReview ? 0 : 1,
        needs_review: needsReview,
        review_note: reviewNote,
      },
    ])
    .select("id")
    .single();

  if (referralError || !referralRow) {
    console.error("Failed to insert seeder referral:", referralError?.message);
    return;
  }

  console.log(
    `Seeder referral linked: seeder ${seederId} (${source}) ← founder ${founderEmail} (${tier}, payout ${payoutAmountCents}¢/mo)${needsReview ? " [NEEDS REVIEW]" : ""}`
  );

  if (!needsReview) {
    // Record month 1 against whichever invoice Checkout already paid,
    // so invoice.paid firing for that same invoice later (which Stripe
    // does for the first invoice of a new subscription) is recognized
    // as already-counted rather than double-counted.
    const firstInvoiceId = await resolveFirstInvoiceId(stripeSubscriptionId);
    if (firstInvoiceId) {
      const { error: invoiceError } = await supabaseAdmin
        .from("seeder_referral_confirmed_invoices")
        .insert({
          seeder_referral_id: referralRow.id,
          stripe_invoice_id: firstInvoiceId,
          month_number: 1,
        });
      if (invoiceError) {
        console.error(
          `Failed to record first confirmed invoice for referral ${referralRow.id}:`,
          invoiceError.message
        );
      }
    } else {
      console.warn(
        `Could not resolve first invoice id for subscription ${stripeSubscriptionId} — month 1 counted via months_confirmed only, not invoice-deduped. A duplicate invoice.paid for this same invoice could double-count.`
      );
    }
  }
}

async function resolveFirstInvoiceId(stripeSubscriptionId: string): Promise<string | null> {
  if (!stripeSubscriptionId) return null;
  try {
    const subscription = await stripe.subscriptions.retrieve(stripeSubscriptionId, {
      expand: ["latest_invoice"],
    });
    const latestInvoice = subscription.latest_invoice;
    if (typeof latestInvoice === "string") return latestInvoice;
    return latestInvoice?.id || null;
  } catch (err) {
    console.error("Failed to retrieve subscription's latest invoice:", err);
    return null;
  }
}

// ─────────────────────────────────────────────────────────────
// invoice.paid — ongoing recurring months, confirmed only when
// Stripe actually confirms payment (never from elapsed time alone)
// ─────────────────────────────────────────────────────────────

async function handleInvoicePaid(invoice: Stripe.Invoice) {
  // The first invoice of a new subscription is already counted as
  // month 1 at checkout.session.completed time (see above) — skip it
  // here so it is never counted twice.
  if (invoice.billing_reason === "subscription_create") {
    return;
  }

  // invoice.subscription (the old direct field) no longer exists on
  // this Stripe API version — confirmed against a real invoice object,
  // not just the type definitions. The subscription id now lives under
  // parent.subscription_details.subscription.
  const subDetails = invoice.parent?.subscription_details?.subscription;
  const subscriptionId = typeof subDetails === "string" ? subDetails : subDetails?.id || "";
  if (!subscriptionId) return;

  // A subscription id is no longer unique across seeder_referrals on
  // its own — an attribution conflict legitimately creates two rows
  // (one per candidate seeder) sharing the same subscription id, both
  // needs_review. Fetch every match rather than assuming one row.
  const { data: matches } = await supabaseAdmin
    .from("seeder_referrals")
    .select("id, months_confirmed, needs_review, status")
    .eq("stripe_subscription_id", subscriptionId);

  const payable = (matches ?? []).filter((r) => !r.needs_review);
  if (payable.length === 0) return; // No non-disputed attribution for this subscription — nothing to do.
  if (payable.length > 1) {
    console.warn(
      `invoice.paid: subscription ${subscriptionId} has ${payable.length} non-disputed seeder_referrals rows — cannot uniquely credit, skipping rather than guessing.`
    );
    return;
  }
  const referral = payable[0];
  if (referral.status !== "active") return; // Canceled, etc. — no further accrual.
  if (referral.months_confirmed >= 12) return; // 12-month window already exhausted.

  const nextMonth = referral.months_confirmed + 1;

  // The UNIQUE(stripe_invoice_id) constraint is what actually prevents
  // double-counting — this insert either succeeds exactly once ever
  // for this invoice, or fails as a duplicate.
  const { error: invoiceError } = await supabaseAdmin
    .from("seeder_referral_confirmed_invoices")
    .insert({
      seeder_referral_id: referral.id,
      stripe_invoice_id: invoice.id,
      month_number: nextMonth,
    });

  if (invoiceError) {
    // Duplicate delivery of an already-processed invoice — expected
    // and harmless, not logged as an error.
    if (invoiceError.code === "23505") return;
    console.error("Failed to record confirmed invoice:", invoiceError.message);
    return;
  }

  const { error: updateError } = await supabaseAdmin
    .from("seeder_referrals")
    .update({ months_confirmed: nextMonth })
    .eq("id", referral.id);

  if (updateError) {
    console.error("Failed to update months_confirmed:", updateError.message);
  } else {
    console.log(`Seeder referral ${referral.id}: month ${nextMonth} confirmed (invoice ${invoice.id})`);
  }
}

// ─────────────────────────────────────────────────────────────
// One-time gift (payment mode)
// ─────────────────────────────────────────────────────────────

async function handleOneTimeGift(session: Stripe.Checkout.Session) {
  const email =
    session.customer_details?.email || session.customer_email || "";
  const name = session.customer_details?.name || "";
  const referralCode = (session.metadata?.referral_code as string) || "";
  const wantsMail = session.metadata?.wants_mail !== "false";
  const stripeCustomerId =
    typeof session.customer === "string"
      ? session.customer
      : session.customer?.id || "";

  const amountCents = session.amount_total ?? 0;
  const amountDollars = Math.round(amountCents / 100);

  const shipping = extractShipping(session);

  // --- Insert founder row (one-time shape) ---
  const { error: founderError } = await supabaseAdmin
    .from("founders")
    .insert([
      {
        name,
        email,
        tier: "gift",
        amount: amountDollars,
        stripe_customer_id: stripeCustomerId,
        stripe_subscription_id: null,
        subscription_status: null,
        referral_code: referralCode || null,
        referred_by: null,
        status: "completed",
        city: null,
        state: null,
        why: null,
        wants_physical_mail: wantsMail,
        ...(shipping ?? {}),
      },
    ]);

  if (founderError) {
    console.error("Failed to insert one-time founder:", founderError.message);
  } else {
    console.log(`One-time gift founder created: ${email} ($${amountDollars})`);
  }

  // --- Resolve and record seeder attribution (referral + listing) ---
  const { candidates, listingIdBySeeder } = await resolveAttributionCandidates(referralCode, email);
  const resolution = resolveAttribution(candidates);

  if (resolution.kind === "resolved") {
    await createSeederReferralOneTime({
      seederId: resolution.seederId,
      source: resolution.source,
      listingId: resolution.source === "listing_conversion" ? listingIdBySeeder[resolution.seederId] : null,
      founderEmail: email,
      founderName: name,
      stripeCustomerId,
      stripeCheckoutSessionId: session.id,
      amountCents,
      needsReview: false,
      reviewNote: null,
    });
  } else if (resolution.kind === "conflict") {
    console.warn(
      `Attribution conflict for ${email} (one-time): referral/listing point to different seeders — both recorded, flagged for review.`
    );
    for (const candidate of resolution.candidates) {
      await createSeederReferralOneTime({
        seederId: candidate.seederId,
        source: candidate.source,
        listingId: candidate.source === "listing_conversion" ? listingIdBySeeder[candidate.seederId] : null,
        founderEmail: email,
        founderName: name,
        stripeCustomerId,
        stripeCheckoutSessionId: session.id,
        amountCents,
        needsReview: true,
        reviewNote: "Referral link and seeded-listing conversion point to different seeders for the same contribution.",
      });
    }
  }

  // --- Send one-time confirmation email ---
  if (!founderError && email) {
    try {
      const {
        subject,
        html: emailHtml,
        text: emailText,
      } = oneTimeGiftConfirmationEmail({
        name: name || undefined,
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: email,
        subject,
        html: emailHtml,
        text: emailText,
      });

      console.log(`One-time gift confirmation email sent to ${email}`);
    } catch (emailErr) {
      console.error("One-time gift email failed to send:", emailErr, { email });
    }

    // --- Send internal notification to Ren ---
    try {
      const notification = notifyFounderJoinedEmail({
        name: name || "",
        email,
        tier: "gift",
        amount: amountDollars,
        referralCode: referralCode || null,
        isSubscription: false,
      });

      await resend.emails.send({
        from: FROM_EMAIL,
        to: "founder@canarycommons.org",
        subject: notification.subject,
        html: notification.html,
        text: notification.text,
      });

      console.log(`One-time gift notification sent to founder@canarycommons.org`);
    } catch (notifyErr) {
      console.error("One-time gift notification email failed:", notifyErr);
    }
  }
}

async function createSeederReferralOneTime(params: {
  seederId: string;
  source: AttributionSource;
  listingId: string | null;
  founderEmail: string;
  founderName: string;
  stripeCustomerId: string;
  stripeCheckoutSessionId: string;
  amountCents: number;
  needsReview: boolean;
  reviewNote: string | null;
}) {
  const {
    seederId,
    source,
    listingId,
    founderEmail,
    founderName,
    stripeCustomerId,
    stripeCheckoutSessionId,
    amountCents,
    needsReview,
    reviewNote,
  } = params;

  // 15% payout for one-time gifts (vs 25% for subscriptions) — applies
  // uniformly regardless of amount, including Bridge-the-Commons-sized
  // gifts of $500+ when those are recorded manually (see the Bridge
  // admin flow, a separate code path from this webhook).
  const payoutAmountCents = Math.round(amountCents * 0.15);
  const today = new Date().toISOString().slice(0, 10);

  const { error: referralError } = await supabaseAdmin
    .from("seeder_referrals")
    .insert([
      {
        seeder_id: seederId,
        source,
        listing_id: listingId,
        founder_email: founderEmail,
        founder_name: founderName,
        stripe_customer_id: stripeCustomerId,
        stripe_checkout_session_id: stripeCheckoutSessionId || null,
        month_joined: today,
        status: "completed",
        tier: "gift",
        amount: amountCents,
        payout_amount: payoutAmountCents,
        payouts_paid: 0,
        needs_review: needsReview,
        review_note: reviewNote,
      },
    ]);

  if (referralError) {
    console.error("Failed to insert seeder referral (one-time):", referralError.message);
  } else {
    console.log(
      `Seeder referral linked (one-time): seeder ${seederId} (${source}) ← founder ${founderEmail} (gift $${Math.round(amountCents / 100)}, payout ${payoutAmountCents}¢)${needsReview ? " [NEEDS REVIEW]" : ""}`
    );
  }
}

// ─────────────────────────────────────────────────────────────
// customer.subscription.deleted
// ─────────────────────────────────────────────────────────────

async function handleSubscriptionDeleted(subscription: Stripe.Subscription) {
  const subscriptionId = subscription.id;

  // --- Update the founder's status ---
  const { error: founderError } = await supabaseAdmin
    .from("founders")
    .update({
      subscription_status: "canceled",
      status: "canceled",
    })
    .eq("stripe_subscription_id", subscriptionId);

  if (founderError) {
    console.error(
      "Failed to update founder on cancellation:",
      founderError.message
    );
  } else {
    console.log(`Founder subscription canceled: ${subscriptionId}`);
  }

  // --- Cancel the seeder referral for this specific subscription ---
  // Matched by subscription id, not customer id: a customer could in
  // principle have more than one subscription, and this event names
  // exactly one of them. stripe_subscription_id is now set by
  // createSeederReferralForSubscription at creation time for every
  // subscription referral going forward.
  const { error: referralError } = await supabaseAdmin
    .from("seeder_referrals")
    .update({ status: "canceled" })
    .eq("stripe_subscription_id", subscriptionId)
    .eq("status", "active");

  if (referralError) {
    console.error(
      "Failed to cancel seeder referral:",
      referralError.message
    );
  } else {
    console.log(`Seeder referral canceled for subscription: ${subscriptionId}`);
  }
}

// ─────────────────────────────────────────────────────────────
// charge.refunded — full or partial, one-time or recurring
// ─────────────────────────────────────────────────────────────

async function handleChargeRefunded(charge: Stripe.Charge) {
  // amount_refunded is always the cumulative total refunded on this
  // charge so far (not a delta) — so writing it directly is correct
  // and safe even if this event fires more than once for the same
  // charge (e.g. two separate partial refunds).
  const refundedCents = charge.amount_refunded;
  const paymentIntentId =
    typeof charge.payment_intent === "string" ? charge.payment_intent : charge.payment_intent?.id;
  const customerId = typeof charge.customer === "string" ? charge.customer : charge.customer?.id;

  // Note on matching precision: Charge objects on this Stripe API
  // version carry no invoice reference at all (confirmed directly
  // against a real charge — charge.invoice is not present, nor is
  // paymentIntent.invoice), so a refund can't be traced to one exact
  // month's invoice via direct field access the way invoice.paid can
  // be traced to a subscription. One-time gifts are still matched
  // precisely (via the checkout session). Recurring refunds fall back
  // to matching by customer — exact when a customer has a single
  // seeder-attributed subscription (the normal case), and explicitly
  // skipped (not guessed) when that's not uniquely true.
  // A checkout session id is no longer unique across seeder_referrals
  // on its own — an attribution conflict legitimately creates two rows
  // (one per candidate seeder) sharing the same session id. Both are
  // already needs_review; a refund against that session applies to
  // both, so every matching row is updated rather than assuming one.
  let referralIds: string[] = [];
  let matchPrecision: "exact" | "by_customer" = "exact";

  if (paymentIntentId) {
    try {
      const sessions = await stripe.checkout.sessions.list({ payment_intent: paymentIntentId, limit: 1 });
      const sessionId = sessions.data[0]?.id;
      if (sessionId) {
        const { data: referrals } = await supabaseAdmin
          .from("seeder_referrals")
          .select("id")
          .eq("stripe_checkout_session_id", sessionId);
        referralIds = (referrals ?? []).map((r) => r.id);
      }
    } catch (err) {
      console.error("Failed to resolve checkout session for refund:", err);
    }
  }

  if (referralIds.length === 0 && customerId) {
    const { data: candidates } = await supabaseAdmin
      .from("seeder_referrals")
      .select("id")
      .eq("stripe_customer_id", customerId)
      .eq("status", "active");
    if (candidates && candidates.length === 1) {
      referralIds = [candidates[0].id];
      matchPrecision = "by_customer";
    } else if (candidates && candidates.length > 1) {
      console.warn(
        `charge.refunded: customer ${customerId} has ${candidates.length} active seeder referrals — cannot uniquely match, skipping rather than guessing.`
      );
    }
  }

  if (referralIds.length === 0) {
    console.log(`charge.refunded: no seeder referral matched (payment_intent=${paymentIntentId}, customer=${customerId}) — nothing to adjust.`);
    return;
  }

  // Compensation on a refunded contribution is never auto-clawed-back
  // once paid — there is no per-row record of which specific referral
  // a given seeder_payouts entry covered (payouts are a simple
  // seeder-level ledger, by design, per the agreed lean scope). The
  // safe default whenever money moves backward on a row is to flag it
  // for Ren's review rather than guess: refunded_cents is still
  // recorded (so the computed entitlement already reflects the
  // refund for anything not yet paid), and needs_review removes it
  // from payable totals until she's looked at it either way.
  const { error } = await supabaseAdmin
    .from("seeder_referrals")
    .update({
      refunded_cents: refundedCents,
      needs_review: true,
      review_note: `Refund of $${(refundedCents / 100).toFixed(2)} recorded on ${new Date().toISOString().slice(0, 10)}${matchPrecision === "by_customer" ? " (matched by customer, not by exact charge)" : ""} — review before paying out or adjusting.`,
    })
    .in("id", referralIds);

  if (error) {
    console.error("Failed to record refund on seeder referral:", error.message);
  } else {
    console.log(`Seeder referral(s) ${referralIds.join(", ")}: refund of ${refundedCents}¢ recorded, flagged for review.`);
  }
}
