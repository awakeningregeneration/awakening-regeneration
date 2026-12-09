-- ============================================================
-- ROLLBACK for supabase/migrations/20261208_illumination_coarse_cache_rls.sql.
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- Restores the pre-this-migration state: RLS disabled, no policy.
-- This reopens the Security Advisor's "RLS Disabled in Public" flag
-- on illumination_coarse_cache (back to today's actual state), but
-- does NOT reopen any write exposure — anon/authenticated's grants on
-- this table (SELECT only) are untouched by this migration and this
-- rollback alike; neither one ever changes them.
--
-- Safe to run with the current app code unchanged either way: the
-- /api/map/illumination route's band-0 SELECT works identically with
-- or without RLS enabled here, since the policy only ever mirrored
-- what the grants already allowed.
-- ============================================================

BEGIN;

DROP POLICY IF EXISTS "Public read illumination_coarse_cache" ON public.illumination_coarse_cache;
ALTER TABLE public.illumination_coarse_cache DISABLE ROW LEVEL SECURITY;

COMMIT;
-- ============================================================
