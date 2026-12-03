-- ============================================================
-- NOT YET APPLIED — this is a REVIEWED RECOMMENDATION from the
-- 2026-12-05 Supabase grants/RLS audit, not an automatic change.
-- No production permission was touched while producing this. Full
-- writeup: docs/PROJECT_GUIDE.md §4.1a. Rollback script (kept
-- outside this migrations directory, since it is not itself a
-- forward migration to run in sequence):
-- supabase/rollbacks/20261205_revoke_anon_authenticated_grants_audit_ROLLBACK.sql
--
-- Scoped to exactly SELECT, INSERT, UPDATE, DELETE — not the ALL
-- keyword — on purpose. Supabase's REST API (the only way this audit
-- can observe grants at all; information_schema and pg_catalog are
-- not exposed to it) only ever exercises those four privilege types;
-- TRUNCATE/REFERENCES/TRIGGER are invisible to this audit either way
-- and are deliberately left untouched by this migration rather than
-- assumed absent. This also makes the rollback script a provably
-- exact mirror of this one — GRANT of the identical, explicitly
-- named privilege list, never the broader ALL, so reverting can
-- never hand back more than this migration took away.
--
-- Finding: nearly every table in this database (34 of 38 — every
-- table except the 4 already protected, see below) currently carries
-- broad anon/authenticated
-- INSERT/UPDATE/DELETE grants at the Postgres permission layer — not
-- because the app needs them (confirmed by reading every API route
-- AND every client component; see below), but because Supabase's
-- default table-creation privileges include them unless a migration
-- explicitly REVOKEs them, and most of this project's tables predate
-- that practice. Row Level Security is doing ALL of the real
-- protective work today — confirmed empirically by testing real rows
-- (not just non-matching ids) across 10 tables spanning the most
-- sensitive data (seeders, founders, stewards, bridge_inquiries,
-- seeder_login_tokens, stewardship_claims, seeder_referrals,
-- listings, email_queue, search_logs): every one correctly blocked
-- an anon write despite the grant existing and a real matching row
-- being present.
--
-- This means the broad grants are currently harmless but are a
-- single point of failure: if RLS were ever accidentally disabled,
-- or a future migration added an overly-permissive policy on any of
-- these tables, there would be no grant-layer backstop at all — anon
-- could read/write freely, with nothing else standing in the way.
--
-- Indirect access via functions and views, fully characterized:
-- - No views exist in this schema — all 38 Data-API-exposed objects
--   are real tables (confirmed: definitions count == non-RPC path
--   count == 38, one-to-one).
-- - Exactly 6 RPC functions are exposed. Three (publish_seeder_content,
--   record_bridge_gift_received, record_manual_attribution_recurring)
--   already explicitly REVOKE EXECUTE FROM anon — confirmed: anon
--   gets 42501 "permission denied for function" on all three, cannot
--   even begin executing them. generate_affiliate_slug is a pure,
--   side-effect-free string transform (confirmed: no table access,
--   returns a slug string) — irrelevant to any table grant. The
--   remaining two (flag_listing, flag_story) are addressed below.
-- - No client component anywhere in this codebase constructs a
--   Supabase client directly (confirmed by a full repo search) — the
--   browser never talks to Supabase except through this app's own
--   Next.js API routes. So "legitimate anon/authenticated read
--   access" is fully enumerated by reading every API route, not an
--   open-ended question.
--
-- A full, direct read of every API route in this codebase (not an
-- assumption) found exactly ONE genuine, load-bearing exception:
-- `listings` needs real anon SELECT (public map reads, and the
-- public listing-count endpoint) and anon INSERT (the public
-- /submit form posts directly with the anon key, in
-- app/api/listings/route.ts) — relying on RLS alone to keep that
-- INSERT path safe, which it does. Every other public-facing form in
-- this app (stories, affiliate resources, constellation submissions,
-- unmet-needs, search-log, the legacy founders form, listing edits)
-- already routes its actual database write through the service-role
-- key server-side, despite the form itself being public — so
-- revoking anon/authenticated's broad grants on every table below
-- has zero effect on any feature that currently works.
--
-- listing_flags and story_flags — BOTH deliberately excluded.
-- - flag_listing, called by anon with a REAL, active, existing
--   listing id (not a fake one), fails with: "42501: new row
--   violates row-level security policy for table listing_flags".
--   This is a genuine RLS rejection, reproduced against a real row —
--   meaning anonymous listing-flagging appears to be broken in
--   production right now, independent of anything in this migration.
--   An earlier draft of this migration reasoned that, because anon
--   cannot successfully write here today regardless of the grant,
--   revoking the grant would be a safe no-op — and included it.
--   **Corrected 2026-12-05, same day: deliberately excluded instead.**
--   Community flagging is a real moderation tool (see
--   docs/PROJECT_GUIDE.md §2.6) and the right sequencing is to repair
--   and verify it first, then decide its grants once its real
--   permission needs are known — not to lock in a permission change
--   around a feature that's currently broken and unrepaired. This is
--   now tracked as a high-priority outstanding item in
--   docs/PROJECT_GUIDE.md §4.1.
-- - flag_story, called by anon (no real story exists in production
--   to test against — the table is empty), fails instead with:
--   "23503: insert or update on table story_flags violates foreign
--   key constraint" — a referential-integrity error, which only
--   fires *after* RLS and the grant check both pass. This means
--   anon's write path into story_flags is NOT currently blocked the
--   way listing_flags's is, so this audit cannot rule out that
--   revoking anon's table grant here would break live
--   story-flagging once a real story exists to flag. Resolved by one
--   direct check: run
--     SELECT proname, prosecdef FROM pg_proc WHERE proname = 'flag_story';
--   in the Supabase SQL Editor. prosecdef = true means the function
--   runs as its owner (typically bypassing RLS and any caller-level
--   grant), in which case story_flags can be added to this migration
--   safely; prosecdef = false means it runs as the caller (anon), in
--   which case story_flags must keep its grant for anon or
--   flag_story must be converted to SECURITY DEFINER first.
--
-- Already protected before this audit (not touched here):
-- seeder_content_versions, seeder_payouts,
-- seeder_referral_confirmed_invoices, stripe_webhook_events — all
-- already have an explicit REVOKE ALL from the migrations that
-- created them this past week.
-- ============================================================

BEGIN;

-- `listings` keeps anon SELECT + INSERT (both genuinely used by the
-- app); only UPDATE/DELETE are revoked — no code path anywhere
-- updates or deletes a listing using the anon key, every edit path
-- (seeder, steward, admin) already goes through the service role.
REVOKE UPDATE, DELETE ON listings FROM anon, authenticated;

-- listing_flags and story_flags are NOT included — see the writeup
-- above. listing_flags stays excluded until anonymous flagging is
-- repaired and verified (docs/PROJECT_GUIDE.md §4.1); story_flags
-- stays excluded pending the prosecdef check described above.

REVOKE SELECT, INSERT, UPDATE, DELETE ON affiliate_partners FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON affiliate_resources FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON affiliate_stewards FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON bridge_inquiries FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_approaches FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_example_approaches FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_examples FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_links FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_submissions FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON constellation_topics FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON contributors FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON email_queue FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON email_queue_alerts FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON founders FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON listing_edits FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON listing_locations FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON resources FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON search_logs FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON seeder_listing_credits FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON seeder_login_tokens FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON seeder_referrals FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON seeders FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON steward_edit_sessions FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON stewards FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON stewardship_claims FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON stewardship_disputes FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON stories FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON support_resources FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON synonym_candidates FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON synonym_groups FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON unmet_needs FROM anon, authenticated;

COMMIT;
