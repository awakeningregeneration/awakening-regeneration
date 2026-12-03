-- ============================================================
-- Seeder compensation — Stage 1 (reuse-first, lean schema)
--
-- seeder_referrals and bridge_inquiries both predate migration
-- tracking (created directly in Supabase, like `listings`), so this
-- file only adds to them — it does not attempt to restate their full
-- existing schema.
--
-- Run manually in the Supabase SQL Editor.
-- ============================================================

-- ── seeder_referrals: extend to cover every attribution source,
-- not just the referral-link path, and to support confirmed-vs-
-- projected recurring accounting (see Stage 2). ──

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'referral_link'
    CHECK (source IN ('referral_link', 'listing_conversion', 'bridge_manual', 'in_person_manual'));

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS listing_id UUID REFERENCES listings(id) ON DELETE SET NULL;

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS refunded_cents INTEGER NOT NULL DEFAULT 0;

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS needs_review BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS review_note TEXT;

-- Confirmed-vs-projected recurring accounting (Stage 2): a month only
-- counts once Stripe has actually confirmed that month's payment, per
-- the accounting requirement that elapsed time alone is never earned
-- compensation. Starts at 1 for subscriptions created via a completed
-- checkout (that first payment already succeeded by definition), 0 for
-- one-time gifts (irrelevant for those) and manual entries.
ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS months_confirmed INTEGER NOT NULL DEFAULT 0
    CHECK (months_confirmed BETWEEN 0 AND 12);

-- Duplicate-payment protection at the data layer, not just app logic.
-- Partial unique indexes so one-time rows (no subscription) and manual
-- rows (no Stripe id at all) don't collide with each other under a
-- plain UNIQUE constraint.
--
-- seeder_referrals has never had a stripe_subscription_id column —
-- only stripe_customer_id (confirmed directly against the production
-- schema; stripe_subscription_id exists only on the unrelated
-- `founders` table). Adding it here before indexing it.
ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS stripe_subscription_id TEXT;

-- Scoped to (seeder_id, stripe_subscription_id) rather than the
-- Stripe id alone: a genuine attribution conflict legitimately
-- inserts two rows sharing one subscription id (one per candidate
-- seeder, both needs_review) — see 20261204_seeder_referrals_conflict_unique_fix.sql,
-- which corrected this after the single-column version (applied
-- here originally) was found to silently drop the second conflict
-- row.
CREATE UNIQUE INDEX IF NOT EXISTS seeder_referrals_seeder_subscription_unique
  ON seeder_referrals (seeder_id, stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

ALTER TABLE seeder_referrals
  ADD COLUMN IF NOT EXISTS stripe_checkout_session_id TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS seeder_referrals_seeder_checkout_session_unique
  ON seeder_referrals (seeder_id, stripe_checkout_session_id)
  WHERE stripe_checkout_session_id IS NOT NULL;

-- ── Recurring-compensation dedup, keyed on the real Stripe invoice ──
-- `months_confirmed` is a fast-read cache; this table is the actual
-- source of truth the webhook writes to. The UNIQUE on
-- stripe_invoice_id is what makes double-counting structurally
-- impossible, not just unlikely: Stripe fires both
-- checkout.session.completed and invoice.paid for a new subscription's
-- first invoice. When checkout.session.completed creates the
-- seeder_referrals row, it also inserts month_number=1 here using that
-- first invoice's id. When invoice.paid later fires for that exact
-- same invoice, the webhook's insert attempt for "the next month" hits
-- this same stripe_invoice_id and is rejected by the constraint — it
-- is the same invoice, not a new month, so it cannot be counted again.
-- Any other retried/duplicate webhook delivery is rejected the same
-- way, for the same reason.
CREATE TABLE IF NOT EXISTS seeder_referral_confirmed_invoices (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seeder_referral_id UUID NOT NULL REFERENCES seeder_referrals(id) ON DELETE CASCADE,
  stripe_invoice_id TEXT NOT NULL,
  month_number INTEGER NOT NULL CHECK (month_number BETWEEN 1 AND 12),
  confirmed_at TIMESTAMPTZ DEFAULT now() NOT NULL,
  UNIQUE (stripe_invoice_id),
  UNIQUE (seeder_referral_id, month_number)
);

CREATE INDEX IF NOT EXISTS idx_seeder_referral_confirmed_invoices_referral
  ON seeder_referral_confirmed_invoices(seeder_referral_id);

-- ── bridge_inquiries: carry referral attribution through the
-- inquiry, and record what's needed once a gift is actually received. ──

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS referral_code TEXT;

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS seeder_id UUID REFERENCES seeders(id) ON DELETE SET NULL;

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS received_amount_cents INTEGER;

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS received_at DATE;

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS payment_method TEXT;

ALTER TABLE bridge_inquiries
  ADD COLUMN IF NOT EXISTS seeder_referral_id UUID REFERENCES seeder_referrals(id) ON DELETE SET NULL;

-- ── seeder_payouts: the one genuinely new table — manual payout
-- records (check, cash, etc.), ledger only, no payment automation. ──

CREATE TABLE IF NOT EXISTS seeder_payouts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  seeder_id UUID NOT NULL REFERENCES seeders(id) ON DELETE RESTRICT,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  method TEXT NOT NULL,
  paid_at DATE NOT NULL,
  notes TEXT,
  recorded_by TEXT,
  created_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_seeder_payouts_seeder_id ON seeder_payouts(seeder_id);

-- ── Idempotency for the Stripe webhook: financial writes must
-- complete before an event is marked processed, and a failed handler
-- must be safely retryable — see app/api/stripe/webhook/route.ts. ──

CREATE TABLE IF NOT EXISTS stripe_webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ DEFAULT now() NOT NULL
);

-- ── Row Level Security + explicit grants: all access to this data
-- goes through server-side API routes using the service-role key,
-- exactly like every other table in this project. RLS denies
-- anon/authenticated by default (no policies defined); the REVOKEs
-- below are defense-in-depth at the permission layer too, not just
-- the policy layer. service_role is unaffected by either — Supabase
-- configures it to bypass RLS, and it is never revoked here. ──

ALTER TABLE seeder_payouts ENABLE ROW LEVEL SECURITY;
ALTER TABLE stripe_webhook_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE seeder_referral_confirmed_invoices ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON seeder_payouts FROM anon, authenticated;
REVOKE ALL ON stripe_webhook_events FROM anon, authenticated;
REVOKE ALL ON seeder_referral_confirmed_invoices FROM anon, authenticated;
