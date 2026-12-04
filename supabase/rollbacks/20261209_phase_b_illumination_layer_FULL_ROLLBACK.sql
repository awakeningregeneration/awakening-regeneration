-- ============================================================
-- FULL ROLLBACK for supabase/migrations/20261209_phase_b_illumination_layer.sql.
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- ************************************************************
-- * WARNING — READ BEFORE RUNNING.                            *
-- * This restores the ORIGINAL, PRE-PHASE-B GRANT on           *
-- * `listings`, which includes direct `SELECT` for `anon` and  *
-- * `authenticated`. That is the exact direct-REST privacy     *
-- * bypass this project's foundational fix #1 closed (anon's   *
-- * SELECT on `listings` let any caller with the public anon   *
-- * key read `steward_email`, `outreach_notes`, `bounce_info`, *
-- * `manual_outreach_at` straight off the table, regardless of *
-- * anything the application code filters). Running this file  *
-- * SILENTLY REOPENS THAT EXPOSURE the moment it commits — the  *
-- * app will look and behave fine; only a direct Supabase REST  *
-- * call reveals the hole again.                                *
-- *                                                              *
-- * Use this ONLY if you intend to undo foundational fix #1     *
-- * along with everything else Phase B added. If the actual     *
-- * problem is confined to the illumination/detail/search       *
-- * functions and you want to keep the privacy fix and the      *
-- * lights-counter fix in place, use                             *
-- * 20261209_phase_b_illumination_layer_PARTIAL_ROLLBACK.sql     *
-- * instead — that is the default, safer choice.                *
-- ************************************************************
--
-- Restores the pre-Phase-B state, including foundational fix #1
-- (anon's SELECT on `listings`) — restoring it to exactly what Query
-- 2 confirmed was really there before this migration (all seven of
-- SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER, per the
-- 2026-12-08 grants work), not a guess.
--
-- IMPORTANT: if this rollback is ever run, the paired app code must
-- be rolled back in the same deploy — app/api/listings/route.ts's
-- GET/POST handlers depend on the service-role client and the
-- generated-id insert pattern this migration's companion app change
-- introduced; reverting the grants without reverting that code would
-- break both reads and writes on `listings`, not restore them. The
-- lights counter (app/api/listings/count/route.ts) is the one
-- exception — it is backward-compatible by design (tries the RPC,
-- falls back to the direct anon count) and keeps working either way.
-- ============================================================

BEGIN;

DROP FUNCTION IF EXISTS get_active_listings_count();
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

-- Not dropping the postgis extension itself — other future work may
-- depend on it being enabled, and extensions are cheap to leave in
-- place; dropping it would also fail here anyway while the columns
-- above still reference the `geography` type until they're removed,
-- which the statements above already handle in the correct order.

-- Restore the exact original grant on `listings`, per Query 2
-- (2026-12-08): all seven privileges, not a guess.
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listings TO anon, authenticated;

COMMIT;
-- ============================================================
