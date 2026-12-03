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
--
-- UPDATE 2026-12-07 (second pass): Query 0/1 returned real results,
-- reconciled into the 20261208 migration and its rollback (two
-- overloads of flag_listing found and dropped; flag_story confirmed
-- already SECURITY DEFINER with search_path pinned; a UNIQUE
-- constraint on story_flags found via its unique_violation catch).
--
-- UPDATE 2026-12-07 (third pass): Query 2 and Query 4 also returned
-- real results (found in Downloads under query-2.csv/query-4.csv —
-- lowercase, not the Query-2.csv capitalization first requested) and
-- are now fully reconciled too:
-- - Query 2 revealed every table in this database, including
--   listing_flags/story_flags, grants anon/authenticated all SEVEN
--   of SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER — not
--   just the four this audit could see through the REST API. Both
--   20261208 and 20261205 (and their rollbacks) now revoke/restore
--   the full seven, explicitly named, proven exact against the real
--   catalog rather than a partial four-privilege guess.
-- - Query 4 confirmed exactly what Query 0's real INSERT statements
--   already implied: `day date NOT NULL` (no default), `reason text
--   NOT NULL`, `details text` nullable, `created_at timestamptz
--   DEFAULT now()` on both tables — independent proof the new
--   function bodies (already written to populate `day`, never set
--   `created_at`) are compatible, not a correction.
-- - The file received as "query-3.csv" was byte-identical to
--   query-2.csv (confirmed via checksum) — Query 2's result appears
--   to have been saved twice, not Query 3's own RLS-policy output.
--   Not blocking (Query 3 is optional/informational), but worth
--   re-running on its own if you want to see it.
--
-- ONLY TWO ITEMS REMAIN OPEN IN THIS ENTIRE AUDIT: Query 5 (the real
-- unique constraint name on listing_flags/story_flags, for a clean
-- follow-up DROP CONSTRAINT) and Query 6 (exact EXECUTE ACL per
-- function, for the rollback's last remaining imprecision). Neither
-- blocks applying 20261208 as written.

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

-- ── Query 4: listing_flags / story_flags real column list, types,
-- nullability, and defaults ──
--
-- Added 2026-12-07, required before finalizing 20261208. The new
-- flag_listing/flag_story bodies in that migration drop the p_day
-- parameter and insert only (listing_id/story_id, ip_hash, reason,
-- details, created_at) — safe only if every OTHER existing column on
-- these two tables is nullable or has a default. If either table has
-- a NOT NULL column with no default that this audit doesn't know
-- about (e.g. a `day` column the old function populated), the new
-- INSERT would fail and the function bodies need adjusting before
-- this is applied.

SELECT
  table_name,
  column_name,
  data_type,
  is_nullable,
  column_default
FROM information_schema.columns
WHERE table_schema = 'public'
  AND table_name IN ('listing_flags', 'story_flags')
ORDER BY table_name, ordinal_position;

-- ── Query 5 (NEW, 2026-12-07): the exact unique/check/FK constraints
-- on listing_flags and story_flags ──
--
-- flag_story's real body (Query 0) catches `unique_violation` on its
-- INSERT — proof a UNIQUE constraint exists on story_flags. The new
-- function bodies in 20261208 handle this defensively (treat a
-- caught unique_violation as a duplicate) so this is NOT required
-- before applying that migration — but knowing the real name lets a
-- small follow-up cleanly DROP the now-stale, day-scoped constraint
-- instead of leaning on the defensive handler indefinitely.

SELECT
  tc.table_name,
  tc.constraint_name,
  tc.constraint_type,
  string_agg(kcu.column_name, ', ' ORDER BY kcu.ordinal_position) AS columns
FROM information_schema.table_constraints tc
JOIN information_schema.key_column_usage kcu
  ON kcu.constraint_name = tc.constraint_name
 AND kcu.table_schema = tc.table_schema
WHERE tc.table_schema = 'public'
  AND tc.table_name IN ('listing_flags', 'story_flags')
GROUP BY tc.table_name, tc.constraint_name, tc.constraint_type
ORDER BY tc.table_name, tc.constraint_type;

-- ── Query 6 (NEW, 2026-12-07): exact EXECUTE grants, per function
-- signature, straight from each function's ACL ──
--
-- Not required to safely apply 20261208 (it only ever REVOKEs/GRANTs,
-- both idempotent regardless of current state) — but this is the one
-- piece the paired rollback script currently cannot prove exactly
-- (it restores EXECUTE to anon/authenticated based on confirmed
-- behavior, not a read ACL). Run this before relying on the rollback
-- for anything beyond "flagging works again."

SELECT
  p.proname,
  pg_get_function_identity_arguments(p.oid) AS signature,
  pg_catalog.array_to_string(p.proacl, E'\n') AS acl
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('flag_listing', 'flag_story', 'admin_resolve_listing_flags', 'admin_resolve_story_flags');
