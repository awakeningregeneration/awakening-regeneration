-- ============================================================
-- ROLLBACK for supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql.
--
-- Kept outside supabase/migrations/ deliberately — this is not a
-- forward migration to run in sequence, it's a contingency script to
-- reach for only if the forward migration causes an unexpected
-- problem and you want to return to the exact prior permission state
-- while investigating.
--
-- Restores EXACTLY the grants the forward migration removes, and
-- nothing more. Each GRANT below names the identical, explicit
-- privilege list (SELECT, INSERT, UPDATE, DELETE) as the matching
-- REVOKE in the forward migration — never the broader ALL keyword.
-- This matters because this audit has no way to see the complete
-- original privilege set for these roles (information_schema and
-- pg_catalog are not exposed through Supabase's REST API, which is
-- the only access this audit has) — so a blanket "GRANT ALL" here
-- could potentially hand back more than the forward migration ever
-- took away (e.g. TRUNCATE/REFERENCES/TRIGGER, if either role somehow
-- held one of those, which this audit could not rule out). Naming the
-- same explicit four privileges in both directions makes this script
-- a provably exact mirror of the forward migration specifically —
-- not independent proof of the true original state, which Query 2 in
-- supabase/diagnostics/20261206_flagging_and_grants_verification_queries.sql
-- establishes directly from the catalog, before relying on either
-- script.
--
-- Does not touch RLS policies or any other setting — the forward
-- migration didn't change any of those either, so none need
-- restoring here.
--
-- Does NOT include listing_flags or story_flags — the forward
-- migration excludes both as of 2026-12-07 (see its comments); their
-- grants, EXECUTE revocation, and function bodies are now one
-- consolidated change in
-- supabase/migrations/20261208_community_flagging_server_side_repair.sql,
-- with its own paired rollback.
--
-- Not expected to be needed: RLS was already doing all the real
-- protective work before the forward migration, and continues to
-- afterward — the forward migration does not change what any real
-- request can successfully do, only what the grant layer alone would
-- permit if RLS were ever bypassed.
-- ============================================================

BEGIN;

GRANT UPDATE, DELETE ON listings TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON affiliate_partners TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON affiliate_resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON affiliate_stewards TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON bridge_inquiries TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_approaches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_example_approaches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_examples TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_links TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_submissions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON constellation_topics TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON contributors TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_queue TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON email_queue_alerts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON founders TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON listing_edits TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON listing_locations TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON search_logs TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON seeder_listing_credits TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON seeder_login_tokens TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON seeder_referrals TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON seeders TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON steward_edit_sessions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON stewards TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON stewardship_claims TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON stewardship_disputes TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON stories TO anon, authenticated;
-- story_flags and listing_flags: see the 20261208 rollback.
GRANT SELECT, INSERT, UPDATE, DELETE ON support_resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON synonym_candidates TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON synonym_groups TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON unmet_needs TO anon, authenticated;

COMMIT;
