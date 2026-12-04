-- ============================================================
-- PARTIAL ROLLBACK for supabase/migrations/20261209_phase_b_illumination_layer.sql.
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- This is the DEFAULT, SAFER rollback choice. It undoes the new
-- illumination/detail/search surface — exactly the part that's
-- actually new, untested-in-production functionality — while
-- deliberately PRESERVING the two things that must never regress:
--
--   1. Foundational fix #1: `anon`/`authenticated` SELECT on
--      `listings` stays REVOKED. This script never touches that
--      grant. Running it cannot reopen the direct-REST privacy
--      bypass (steward_email/outreach_notes/bounce_info/
--      manual_outreach_at readable via a raw Supabase REST call),
--      because the one statement that would reopen it simply isn't
--      here.
--   2. get_active_listings_count() — the lights counter's RPC —
--      stays in place. app/api/listings/count/route.ts is
--      backward-compatible either way (it falls back to a direct
--      anon count if the RPC is missing), but there's no reason to
--      force it onto the fallback path when keeping this one small,
--      isolated, already-verified function costs nothing.
--
-- Use this when the problem is confined to illumination_clusters_mid,
-- illumination_points_in_view, get_listing_detail, search_listings,
-- the coarse cache, or the geom columns/indexes themselves — i.e.
-- the genuinely new map/detail/search surface, not the privacy or
-- counter fixes underneath it.
--
-- If the problem instead requires undoing foundational fix #1 itself
-- (reverting anon's SELECT on `listings`), use
-- 20261209_phase_b_illumination_layer_FULL_ROLLBACK.sql instead, and
-- read its warning first — that one DOES reopen the privacy exposure
-- and requires redeploying the pre-Phase-B app code in the same
-- window.
--
-- Safe to run with the current (Phase B) app code still live: GET
-- and POST on /api/listings already use the service-role client and
-- never depended on these dropped functions. Only the brand-new
-- /api/map/illumination, /api/listings/[id], and /api/search routes
-- will start failing until this is undone or redeployed — nothing
-- currently in production traffic calls them.
-- ============================================================

BEGIN;

DROP FUNCTION IF EXISTS search_listings(text, int);
DROP FUNCTION IF EXISTS get_listing_detail(uuid);
DROP FUNCTION IF EXISTS illumination_points_in_view(double precision,double precision,double precision,double precision,int);
DROP FUNCTION IF EXISTS illumination_clusters_mid(double precision,double precision,double precision,double precision,int);
DROP FUNCTION IF EXISTS refresh_illumination_coarse_cache();
DROP FUNCTION IF EXISTS snap_to_grid(double precision, double precision);
DROP FUNCTION IF EXISTS cell_size_for_band(int);
DROP TABLE IF EXISTS illumination_coarse_cache;
DROP VIEW IF EXISTS illumination_points;

DROP INDEX IF EXISTS listing_locations_geom_gist_idx;
ALTER TABLE listing_locations DROP COLUMN IF EXISTS geom;
DROP INDEX IF EXISTS listings_geom_gist_idx;
ALTER TABLE listings DROP COLUMN IF EXISTS geom;

-- Deliberately NOT included (this is what makes this "partial"):
--   REVOKE/GRANT on `listings` SELECT — foundational fix #1 stays.
--   DROP FUNCTION get_active_listings_count() — the counter RPC stays.
--   DROP EXTENSION postgis — cheap to leave enabled regardless.

COMMIT;
-- ============================================================
