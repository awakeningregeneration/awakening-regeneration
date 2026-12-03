-- ============================================================
-- Fix: recording a Bridge the Commons gift receipt was not atomic.
--
-- The admin route did two separate writes — insert a seeder_referrals
-- row (creating real compensation), then update the bridge_inquiries
-- row to mark it received. A failure on the second write (confirmed
-- live: the status value used didn't match this table's actual CHECK
-- constraint, which only allows 'new' | 'responded' | 'gift_received')
-- left the first write committed — a compensation row with no
-- corresponding receipt record, invisible on the inquiry itself.
-- Confirmed in testing: two such orphaned seeder_referrals rows were
-- actually created before this was caught and cleaned up.
--
-- Fix: do both writes inside one Postgres function call (one implicit
-- transaction), so a failure on either side leaves neither committed.
-- Also re-checks "already received" under the row lock, closing a
-- race where two concurrent submissions could otherwise both pass the
-- application-level check before either write landed.
--
-- Run manually in the Supabase SQL Editor.
-- ============================================================

BEGIN;

CREATE OR REPLACE FUNCTION record_bridge_gift_received(
  p_inquiry_id UUID,
  p_seeder_id UUID,
  p_amount_cents INTEGER,
  p_received_at DATE,
  p_payment_method TEXT
) RETURNS UUID AS $$
DECLARE
  v_inquiry bridge_inquiries;
  v_referral_id UUID;
BEGIN
  SELECT * INTO v_inquiry FROM bridge_inquiries WHERE id = p_inquiry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Inquiry not found';
  END IF;
  IF v_inquiry.received_amount_cents IS NOT NULL THEN
    RAISE EXCEPTION 'This inquiry already has a recorded receipt';
  END IF;

  IF p_seeder_id IS NOT NULL THEN
    INSERT INTO seeder_referrals (
      seeder_id, source, founder_email, founder_name, month_joined,
      status, tier, amount, payout_amount, payouts_paid, needs_review, review_note
    ) VALUES (
      p_seeder_id, 'bridge_manual', v_inquiry.email, v_inquiry.name, p_received_at,
      'completed', 'gift', p_amount_cents, ROUND(p_amount_cents * 0.15)::INTEGER, 0, false, null
    ) RETURNING id INTO v_referral_id;
  END IF;

  UPDATE bridge_inquiries SET
    status = 'gift_received',
    received_amount_cents = p_amount_cents,
    received_at = p_received_at,
    payment_method = p_payment_method,
    seeder_id = p_seeder_id,
    seeder_referral_id = v_referral_id
  WHERE id = p_inquiry_id;

  RETURN v_referral_id;
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION record_bridge_gift_received(UUID, UUID, INTEGER, DATE, TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_bridge_gift_received(UUID, UUID, INTEGER, DATE, TEXT) TO service_role;

-- ============================================================
-- Same fix, same reason: manual in-person attribution for an ongoing
-- subscription inserted the seeder_referrals row, then separately
-- inserted its backing seeder_referral_confirmed_invoices rows (one
-- per already-paid Stripe invoice). A failure on the second step
-- would leave months_confirmed set on the referral with no invoice-id
-- records to dedup against — a later invoice.paid webhook for a month
-- already credited here would have nothing to recognize as a repeat,
-- and could double-count it. Same fix: one function, one transaction.
-- ============================================================

CREATE OR REPLACE FUNCTION record_manual_attribution_recurring(
  p_seeder_id UUID,
  p_founder_email TEXT,
  p_founder_name TEXT,
  p_stripe_customer_id TEXT,
  p_stripe_subscription_id TEXT,
  p_month_joined DATE,
  p_status TEXT,
  p_tier TEXT,
  p_amount_cents INTEGER,
  p_review_note TEXT,
  p_invoice_ids TEXT[]
) RETURNS UUID AS $$
DECLARE
  v_referral_id UUID;
  v_invoice_id TEXT;
  v_month_number INTEGER := 1;
BEGIN
  INSERT INTO seeder_referrals (
    seeder_id, source, founder_email, founder_name, stripe_customer_id,
    stripe_subscription_id, month_joined, status, tier, amount,
    payout_amount, payouts_paid, months_confirmed, needs_review, review_note
  ) VALUES (
    p_seeder_id, 'in_person_manual', p_founder_email, p_founder_name, p_stripe_customer_id,
    p_stripe_subscription_id, p_month_joined, p_status, p_tier, p_amount_cents,
    ROUND(p_amount_cents * 0.25)::INTEGER, 0, COALESCE(array_length(p_invoice_ids, 1), 0), false, p_review_note
  ) RETURNING id INTO v_referral_id;

  FOREACH v_invoice_id IN ARRAY p_invoice_ids LOOP
    INSERT INTO seeder_referral_confirmed_invoices (seeder_referral_id, stripe_invoice_id, month_number)
    VALUES (v_referral_id, v_invoice_id, v_month_number);
    v_month_number := v_month_number + 1;
  END LOOP;

  RETURN v_referral_id;
END;
$$ LANGUAGE plpgsql;

REVOKE EXECUTE ON FUNCTION record_manual_attribution_recurring(UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, INTEGER, TEXT, TEXT[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION record_manual_attribution_recurring(UUID, TEXT, TEXT, TEXT, TEXT, DATE, TEXT, TEXT, INTEGER, TEXT, TEXT[]) TO service_role;

COMMIT;
