-- ============================================================
-- Closes the direct-REST insertion bypass found in the 2026-12-08
-- Security Advisor review (rls_policy_always_true, 4 warnings).
--
-- The gap: listings, listing_locations, constellation_submissions,
-- and search_logs each carry a broad anon/authenticated grant
-- (Supabase's default table-creation privilege behavior -- never
-- hardened for these four, unlike the Dec 5 grants-hardening pass
-- that covered 31 other tables) PLUS an unconditional
-- `WITH CHECK (true)` RLS policy. Together, these mean a raw
-- `POST /rest/v1/listings` call using only the public anon key
-- could insert a row directly -- bypassing rate limiting, geocode
-- cross-validation, duplicate-location checking, and the
-- "at least one category" business rule the app enforces, none of
-- which exist at the database layer. For `listings` specifically,
-- the inserted row would default to status='active' and go live on
-- the public map immediately, with no review step. Confirmed live
-- against a disposable local database restored from production,
-- before writing this fix: a plain anon INSERT with those four
-- columns succeeded and landed as an active row.
--
-- Traced every write to these four tables across the entire
-- codebase before writing this migration, not assumed: every write
-- already uses the service-role client (supabaseAdmin), with exactly
-- one exception -- the public submission route's own `listings`
-- insert (app/api/listings/route.ts), switched to supabaseAdmin in
-- this same change. No other legitimate pathway depends on anon or
-- authenticated holding INSERT/UPDATE/DELETE/TRUNCATE on any of these
-- four tables. SELECT is untouched throughout -- this migration is
-- scoped to writes only, per explicit instruction.
--
-- Deliberately NOT dropping the four "Allow public insert"/"Public
-- submit"/"anon can insert" RLS policies, despite each being an
-- unconditional WITH CHECK (true) -- the REVOKE above is already
-- fully sufficient on its own, since PostgREST/Postgres check
-- table-level grants before RLS is ever evaluated; an attempted
-- insert now fails at the grant check and never reaches the policy.
-- Dropping them was tried and reverted after local testing caught a
-- real regression: on search_logs and constellation_submissions,
-- the INSERT policy was the ONLY policy on the table, so dropping it
-- left RLS enabled with zero policies -- which silently hides every
-- row from anon's SELECT too (RLS-enabled-with-no-matching-policy
-- denies by returning zero rows, not an error), even though the
-- SELECT grant itself was never touched. Confirmed directly: anon's
-- SELECT on search_logs went from correctly returning real rows to
-- silently returning none. The REVOKE alone, with the policies left
-- in place as now-unreachable dead code, has none of this risk and
-- is the smaller, more conservative change regardless.
--
-- Does not touch spatial_ref_sys or any other PostGIS object --
-- untouched pending Supabase Support (ticket SU-588190).
-- ============================================================

BEGIN;

REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.listings FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.listing_locations FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.constellation_submissions FROM anon, authenticated;
REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON public.search_logs FROM anon, authenticated;

COMMIT;

-- ── Verify after applying ──
-- SELECT table_name, grantee, privilege_type FROM information_schema.role_table_grants
--   WHERE table_schema='public' AND table_name IN
--   ('listings','listing_locations','constellation_submissions','search_logs')
--   AND grantee IN ('anon','authenticated') ORDER BY table_name, grantee, privilege_type;
--   -- expect SELECT (where it existed before) + REFERENCES/TRIGGER only;
--   -- no INSERT/UPDATE/DELETE/TRUNCATE
-- SELECT tablename, policyname FROM pg_policies WHERE schemaname='public' AND tablename IN
--   ('listings','listing_locations','constellation_submissions','search_logs');
--   -- expect all pre-existing policies still present, unchanged --
--   -- the always-true INSERT policies are now unreachable but untouched
-- ============================================================
