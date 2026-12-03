-- ============================================================
-- Fix: attribution-conflict rows were being silently dropped.
--
-- Stage 1 added single-column unique indexes on
-- stripe_subscription_id and stripe_checkout_session_id, intended to
-- stop a retried webhook delivery from creating a duplicate row for
-- the same seeder + session. But a genuine attribution conflict
-- (referral link and listing-conversion naming two different
-- seeders for the same contribution) legitimately inserts TWO rows
-- sharing the same subscription/session id — one per candidate
-- seeder, both needs_review. The single-column unique index let the
-- first insert through and silently rejected the second, so only one
-- of the two disputed seeders ever got flagged for review, with no
-- visible error. Confirmed live via a real conflict-case webhook
-- test (two different seeders, one checkout session): only 1 of the
-- expected 2 rows was created.
--
-- Fix: scope the uniqueness to (seeder_id, stripe_..._id) instead of
-- the Stripe id alone. This still blocks a duplicate row for the
-- same seeder + session (the actual intended protection) while
-- allowing exactly one row per distinct candidate seeder when a
-- conflict is real.
--
-- Run manually in the Supabase SQL Editor.
-- ============================================================

BEGIN;

DROP INDEX IF EXISTS seeder_referrals_subscription_unique;

CREATE UNIQUE INDEX IF NOT EXISTS seeder_referrals_seeder_subscription_unique
  ON seeder_referrals (seeder_id, stripe_subscription_id)
  WHERE stripe_subscription_id IS NOT NULL;

DROP INDEX IF EXISTS seeder_referrals_checkout_session_unique;

CREATE UNIQUE INDEX IF NOT EXISTS seeder_referrals_seeder_checkout_session_unique
  ON seeder_referrals (seeder_id, stripe_checkout_session_id)
  WHERE stripe_checkout_session_id IS NOT NULL;

COMMIT;
