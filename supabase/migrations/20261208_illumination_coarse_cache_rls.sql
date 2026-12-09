-- ============================================================
-- Enables RLS on illumination_coarse_cache, closing a Supabase
-- Security Advisor ERROR ("RLS Disabled in Public") found 2026-12-06.
--
-- This is a grant-already-does-this, RLS-was-correctly-skipped case,
-- not a real exposure — re-verified before writing this file:
-- anon/authenticated hold only SELECT on this table (confirmed
-- against production via information_schema.role_table_grants,
-- unchanged since the Dec 4 Phase B deployment), and every column is
-- a cluster aggregate (cell centroid, count, dominant category),
-- never a raw listing field. The Advisor doesn't know about the
-- grants-based design; this migration satisfies it anyway, for free,
-- since this table is one we own and can act on directly — unlike
-- spatial_ref_sys (PostGIS-owned, tracked separately, pending
-- Supabase Support).
--
-- Verified locally before applying anywhere, against a disposable
-- database restored from a same-day production backup with
-- service_role's real BYPASSRLS attribute replicated:
--   - anon's SELECT returns byte-identical rows before and after
--     (14 cells, same content) — RLS changes nothing observable.
--   - anon's INSERT remains blocked (grants already blocked it;
--     confirmed RLS doesn't introduce any new write path either).
--   - service_role's refresh_illumination_coarse_cache()
--     (TRUNCATE + INSERT) continues to work end-to-end — service_role
--     carries BYPASSRLS, so RLS policies never apply to it regardless
--     of what's defined, confirmed against Supabase's own
--     documentation and reproduced locally.
--   - The /api/map/illumination route's actual band-0 query pattern
--     (a bbox-filtered SELECT) returns the same rows as before.
--
-- Scoped to exactly this one table. Does not touch spatial_ref_sys or
-- any other PostGIS object — that remains untouched pending Supabase
-- Support's response (ticket SU-588190), per explicit instruction.
--
-- Schema-qualified throughout (public.illumination_coarse_cache), per
-- explicit instruction, rather than relying on search_path.
-- ============================================================

BEGIN;

ALTER TABLE public.illumination_coarse_cache ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public read illumination_coarse_cache" ON public.illumination_coarse_cache
  FOR SELECT USING (true);

COMMIT;

-- ── Verify after applying ──
-- SELECT relrowsecurity FROM pg_class WHERE relname = 'illumination_coarse_cache'; -- expect true
-- SELECT policyname, cmd, qual FROM pg_policies WHERE tablename = 'illumination_coarse_cache';
-- ============================================================
