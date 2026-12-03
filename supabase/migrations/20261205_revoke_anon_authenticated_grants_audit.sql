-- ============================================================
-- NOT YET APPLIED — this is a REVIEWED RECOMMENDATION from the
-- 2026-12-05 Supabase grants/RLS audit, not an automatic change.
-- Per instruction, no production permission was touched while
-- producing this; run it only after reviewing docs/PROJECT_GUIDE.md
-- §4.1's full writeup of how this was investigated.
--
-- Finding: nearly every table in this database (34 of 38) currently
-- carries broad anon/authenticated INSERT/UPDATE/DELETE grants at
-- the Postgres permission layer — not because the app needs them
-- (confirmed by reading every API route; see below), but because
-- Supabase's default table-creation privileges include them unless a
-- migration explicitly REVOKEs them, and most of this project's
-- tables predate that practice. Row Level Security is doing ALL of
-- the real protective work today — confirmed empirically by testing
-- real rows (not just non-matching ids) across 10 tables spanning
-- the most sensitive data (seeders, founders, stewards,
-- bridge_inquiries, seeder_login_tokens, stewardship_claims,
-- seeder_referrals, listings, email_queue, search_logs): every one
-- correctly blocked an anon write despite the grant existing and a
-- real matching row being present.
--
-- This means the broad grants are currently harmless but are a
-- single point of failure: if RLS were ever accidentally disabled,
-- or a future migration added an overly-permissive policy on any of
-- these tables, there would be no grant-layer backstop at all — anon
-- could read/write freely, with nothing else standing in the way.
--
-- A full, direct read of every API route in this codebase (not an
-- assumption) found exactly ONE genuine, load-bearing exception:
-- `listings` needs real anon SELECT (public map reads) and anon
-- INSERT (the public /submit form posts directly with the anon key,
-- in app/api/listings/route.ts) — relying on RLS alone to keep that
-- INSERT path safe, which it does. Every other public-facing form in
-- this app (stories, affiliate resources, constellation submissions,
-- unmet-needs, search-log, the legacy founders form, listing edits)
-- already routes its actual database write through the service-role
-- key server-side, despite the form itself being public — so
-- revoking anon/authenticated's broad grants on every table below
-- has zero effect on any feature that currently works.
--
-- Deliberately EXCLUDED from this migration, pending a follow-up
-- check: listing_flags and story_flags. Both are written via
-- Postgres RPC functions (flag_listing and its story equivalent)
-- that predate migration tracking, so this audit could not directly
-- confirm whether those functions are SECURITY DEFINER (in which
-- case revoking the caller's own table grant is safe) or run with
-- the caller's own privileges (in which case revoking anon's grant
-- here would break community flagging). Check the function
-- definition in the Supabase SQL Editor before deciding on these two.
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

REVOKE ALL ON affiliate_partners FROM anon, authenticated;
REVOKE ALL ON affiliate_resources FROM anon, authenticated;
REVOKE ALL ON affiliate_stewards FROM anon, authenticated;
REVOKE ALL ON bridge_inquiries FROM anon, authenticated;
REVOKE ALL ON constellation_approaches FROM anon, authenticated;
REVOKE ALL ON constellation_example_approaches FROM anon, authenticated;
REVOKE ALL ON constellation_examples FROM anon, authenticated;
REVOKE ALL ON constellation_links FROM anon, authenticated;
REVOKE ALL ON constellation_submissions FROM anon, authenticated;
REVOKE ALL ON constellation_topics FROM anon, authenticated;
REVOKE ALL ON contributors FROM anon, authenticated;
REVOKE ALL ON email_queue FROM anon, authenticated;
REVOKE ALL ON email_queue_alerts FROM anon, authenticated;
REVOKE ALL ON founders FROM anon, authenticated;
REVOKE ALL ON listing_edits FROM anon, authenticated;
REVOKE ALL ON listing_locations FROM anon, authenticated;
REVOKE ALL ON resources FROM anon, authenticated;
REVOKE ALL ON search_logs FROM anon, authenticated;
REVOKE ALL ON seeder_listing_credits FROM anon, authenticated;
REVOKE ALL ON seeder_login_tokens FROM anon, authenticated;
REVOKE ALL ON seeder_referrals FROM anon, authenticated;
REVOKE ALL ON seeders FROM anon, authenticated;
REVOKE ALL ON steward_edit_sessions FROM anon, authenticated;
REVOKE ALL ON stewards FROM anon, authenticated;
REVOKE ALL ON stewardship_claims FROM anon, authenticated;
REVOKE ALL ON stewardship_disputes FROM anon, authenticated;
REVOKE ALL ON stories FROM anon, authenticated;
REVOKE ALL ON support_resources FROM anon, authenticated;
REVOKE ALL ON synonym_candidates FROM anon, authenticated;
REVOKE ALL ON synonym_groups FROM anon, authenticated;
REVOKE ALL ON unmet_needs FROM anon, authenticated;

COMMIT;
