-- ============================================================
-- ROLLBACK for supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql.
--
-- Kept outside supabase/migrations/ deliberately — this is not a
-- forward migration to run in sequence, it's a contingency script to
-- reach for only if the forward migration causes an unexpected
-- problem and you want to return to the exact prior permission state
-- while investigating.
--
-- UPDATED 2026-12-07: Query 2 (run by Ren directly against the
-- catalog — see supabase/diagnostics/20261206_flagging_and_grants_verification_queries.sql)
-- confirmed the true, complete privilege set this whole time was
-- SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER —
-- identical across every table in this database. This rollback now
-- names all seven explicitly (never the ALL keyword) in every GRANT
-- below, restoring EXACTLY what the forward migration removes and
-- nothing more — now independently proven against the real catalog,
-- not just an internally-consistent mirror of the forward script's
-- own four-privilege guess.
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

GRANT UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listings TO anon, authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON affiliate_partners TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON affiliate_resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON affiliate_stewards TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON bridge_inquiries TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_approaches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_example_approaches TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_examples TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_links TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_submissions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON constellation_topics TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON contributors TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON email_queue TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON email_queue_alerts TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON founders TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listing_edits TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listing_locations TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON search_logs TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON seeder_listing_credits TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON seeder_login_tokens TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON seeder_referrals TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON seeders TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON steward_edit_sessions TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON stewards TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON stewardship_claims TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON stewardship_disputes TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON stories TO anon, authenticated;
-- story_flags and listing_flags: see the 20261208 rollback.
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON support_resources TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON synonym_candidates TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON synonym_groups TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON unmet_needs TO anon, authenticated;

COMMIT;
