-- ============================================================
-- ROLLBACK for supabase/migrations/20261208_restrict_public_write_grants.sql.
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- Restores the original grants. No policy was dropped by the forward
-- migration (see its own comment for why that was tried and
-- reverted), so there is nothing to restore there either.
--
-- IMPORTANT: if this is ever run, the paired app-code change
-- (app/api/listings/route.ts's POST handler switched to the
-- service-role client) does not need to be reverted for anything to
-- keep working — supabaseAdmin never depended on this grant. Running
-- this rollback simply reopens the direct-REST bypass this migration
-- closed, while the app itself keeps working exactly as it does
-- today either way.
-- ============================================================

BEGIN;

-- Deliberately NOT including SELECT for `listings`: that was already
-- revoked before this migration ran (Phase B foundational fix #1,
-- 2026-12-04) — restoring it here would undo that unrelated fix.
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.listings TO anon, authenticated;

GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.listing_locations TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.constellation_submissions TO anon, authenticated;
GRANT INSERT, UPDATE, DELETE, TRUNCATE ON public.search_logs TO anon, authenticated;

COMMIT;
-- ============================================================
