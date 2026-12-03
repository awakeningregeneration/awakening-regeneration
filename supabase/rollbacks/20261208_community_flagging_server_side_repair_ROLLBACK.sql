-- ============================================================
-- ROLLBACK for supabase/migrations/20261208_community_flagging_server_side_repair.sql.
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- HONEST LIMITATION, stated up front rather than glossed over: Steps
-- 1 (new columns), 5 (grants), and 6 (table grants) below are exact,
-- mechanical reversals — no ambiguity. Steps 2-4 (the function
-- bodies) are NOT, and cannot be, an exact reversal on their own.
-- flag_listing and flag_story predate migration tracking; this audit
-- never read their real source, only their behavior. The forward
-- migration's header requires running Query 0 in
-- supabase/diagnostics/20261206_flagging_and_grants_verification_queries.sql
-- and saving its output BEFORE applying 20261208 — paste that saved
-- `pg_get_functiondef` output in place of the placeholder comment
-- below for each function before you ever need to run this rollback.
-- Without that saved output, this rollback can only remove the new
-- functions/columns, not restore the two original function bodies —
-- flagging would then be broken again (back to its pre-2026-12
-- state) rather than fixed, until the real source is found some other
-- way (e.g. Supabase's own point-in-time restore or migration
-- history, if either retains it).
-- ============================================================

BEGIN;

-- ── Reverse Step 6 / Step 5: restore anon/authenticated access ──
GRANT SELECT, INSERT, UPDATE, DELETE ON listing_flags TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON story_flags TO anon, authenticated;

-- ── Reverse Step 2-4: restore the original function bodies ──
-- REQUIRED: replace each placeholder below with the exact
-- `pg_get_functiondef` output captured from Query 0 before 20261208
-- was ever applied. Do not run this section as-is — it is
-- intentionally left incomplete rather than faked.
--
-- <<< PASTE flag_listing's saved CREATE OR REPLACE FUNCTION ... here >>>
-- <<< PASTE flag_story's saved CREATE OR REPLACE FUNCTION ... here >>>

-- Restores EXECUTE to whatever this audit found before Step 5 — not
-- independently re-verified here; Query 1 in the diagnostics file
-- shows the real current state before you rely on this.
DO $$
DECLARE
  target_signature text;
BEGIN
  SELECT 'public.flag_listing(' || pg_get_function_identity_arguments(p.oid) || ')'
  INTO target_signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_listing';
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', target_signature);

  SELECT 'public.flag_story(' || pg_get_function_identity_arguments(p.oid) || ')'
  INTO target_signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_story';
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO anon, authenticated', target_signature);
END $$;

-- Remove the admin moderation functions this migration added (safe —
-- nothing else references them once the Community Review tab's own
-- rollback, if ever needed, is applied first).
DROP FUNCTION IF EXISTS public.admin_resolve_listing_flags(uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_resolve_story_flags(uuid, text, text);

-- ── Reverse Step 1: drop the new columns ──
-- Only safe once nothing still reads them — i.e. after the paired
-- function-body restore above, and after confirming the Community
-- Review tab (which reads reviewed_at/reviewed_by for its history
-- view) is also rolled back or disabled. Dropping these loses the
-- review history those columns recorded — if that history matters,
-- export it first.
ALTER TABLE listing_flags DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE listing_flags DROP COLUMN IF EXISTS reviewed_by;
ALTER TABLE story_flags DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE story_flags DROP COLUMN IF EXISTS reviewed_by;

COMMIT;
-- ============================================================
