-- ============================================================
-- READ-ONLY VERIFICATION QUERIES. Not a migration, not a rollback —
-- kept outside supabase/migrations/ (and separate from
-- supabase/rollbacks/) for the same reason the rollback scripts are:
-- this changes nothing, and shouldn't be confused with something
-- that does. Run these from the Supabase SQL Editor; none of them
-- write anything.
--
-- Why these exist: this entire audit was conducted through
-- Supabase's REST API (supabase-js), which does not expose
-- information_schema or pg_catalog — only the public and
-- graphql_public schemas are reachable that way. Every grants/RLS
-- finding in docs/PROJECT_GUIDE.md §4.1a was established empirically
-- instead (real probe calls distinguishing a permission denial from
-- a validation error, tested against real rows) — rigorous, but
-- indirect. These queries are the direct, authoritative check, and
-- should be run BEFORE applying any of the related migrations:
--   - supabase/migrations/20261208_community_flagging_server_side_repair.sql
--   - supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql
--
-- UPDATED 2026-12-07: the approach changed. Rather than making
-- flag_listing SECURITY DEFINER (which would have brought it to
-- flag_story's existing, imperfect protection level — still directly
-- callable by anon with a fabricated ip_hash), both functions are now
-- called exclusively from the trusted Next.js server routes using the
-- service-role key, and EXECUTE is revoked from anon/authenticated
-- entirely. See §4.1/§4.1a-revised in docs/PROJECT_GUIDE.md. Query 0
-- below is new and required for this approach: the consolidated
-- migration CREATE OR REPLACEs both functions (adding review-cycle
-- dedup), and doing that safely requires seeing their real current
-- source first, not just their security/ownership flags.

-- ── Query 0: the actual current function source (REQUIRED before
-- applying 20261208) ──
--
-- Neither flag_listing nor flag_story was ever created by a tracked
-- migration — their real bodies have never been read, only
-- behaviorally tested (dedup, threshold, the anon RLS failure). The
-- consolidated repair migration replaces both bodies outright (adding
-- the new reviewed_at-based dedup and dropping the p_day parameter),
-- and its rollback can only restore the exact original bodies if you
-- capture this output first and paste it into the rollback script's
-- marked placeholder before running anything. Please run this and
-- save the full output (or paste it back) before applying
-- 20261208_community_flagging_server_side_repair.sql.

SELECT
  p.proname,
  pg_get_functiondef(p.oid) AS full_source
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('flag_listing', 'flag_story');

-- ── Query 1: function ownership, security context, and whether the
-- owner can actually bypass RLS ──
--
-- No longer load-bearing for the fix itself (the new approach uses
-- the service-role key, which bypasses RLS regardless of
-- SECURITY DEFINER/INVOKER or ownership) — kept as useful background
-- on the functions' current configuration.

SELECT
  p.proname,
  p.prosecdef AS is_security_definer,
  r.rolname AS owner,
  r.rolbypassrls AS owner_bypasses_rls,
  pg_get_function_identity_arguments(p.oid) AS signature
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
JOIN pg_roles r ON r.oid = p.proowner
WHERE n.nspname = 'public'
  AND p.proname IN ('flag_listing', 'flag_story', 'publish_seeder_content',
                     'record_bridge_gift_received', 'record_manual_attribution_recurring',
                     'generate_affiliate_slug');

-- ── Query 2: the complete, authoritative grants picture ──
--
-- Every privilege anon/authenticated actually hold on every public
-- table, straight from the catalog — not inferred from REST probing.
-- Run this BEFORE applying the grants-hardening migrations to confirm
-- the SELECT/INSERT/UPDATE/DELETE list this audit used (explicit,
-- not the ALL keyword) actually matches what's really granted, with
-- nothing extra (TRUNCATE/REFERENCES/TRIGGER) this audit had no way
-- to see. Run it again afterward to confirm each migration changed
-- exactly what it says it changes — no more, no less.

SELECT
  table_name,
  grantee,
  string_agg(privilege_type, ', ' ORDER BY privilege_type) AS privileges
FROM information_schema.role_table_grants
WHERE grantee IN ('anon', 'authenticated')
  AND table_schema = 'public'
GROUP BY table_name, grantee
ORDER BY table_name, grantee;

-- ── Query 3 (optional, informational): listing_flags and
-- story_flags RLS policies themselves ──
--
-- Not required to apply any of the migrations above — the fix works
-- by changing the function's execution context, not the policy —
-- but useful background if you want to see what's actually blocking
-- flag_listing today, in its own words.

SELECT
  schemaname,
  tablename,
  policyname,
  permissive,
  roles,
  cmd AS applies_to_command,
  qual AS using_expression,
  with_check AS with_check_expression
FROM pg_policies
WHERE tablename IN ('listing_flags', 'story_flags');
