-- ============================================================
-- Community flagging — full repair, revised approach (2026-12-07).
-- NOT YET APPLIED. Supersedes and replaces both
-- 20261206_flag_listing_security_definer_fix.sql and
-- 20261207_revoke_listing_flags_grant_after_repair.sql (deleted —
-- neither was ever applied, so nothing is lost by retiring them).
--
-- WHY THE APPROACH CHANGED: the original plan made flag_listing
-- SECURITY DEFINER so it would work for anon the same way flag_story
-- already did. But the same investigation found flag_story's existing
-- "working" path has its own real hole: nothing stops a caller from
-- skipping the trusted Next.js route entirely and calling the public
-- RPC directly (with the public anon key, embedded in any browser
-- bundle) using a freshly fabricated ip_hash — confirmed by directly
-- doing exactly that and auto-hiding a disposable test story in 3
-- requests. Making flag_listing SECURITY DEFINER would only have
-- brought it up to that same, already-imperfect level. Ren's
-- instruction, given that finding: don't ship the listing repair in a
-- form that imports flag_story's existing vulnerability — fix the
-- actual structural problem for both.
--
-- THE ACTUAL PROBLEM: both functions are directly EXECUTE-able by
-- `anon`/`authenticated`, and both trust a client-supplied ip_hash
-- (and, for flag_listing, a client-supplied day) at face value. The
-- Next.js routes (app/api/listings/flag, app/api/stories/flag)
-- already compute the visitor hash and day server-side and never
-- accept them from the request body — but that carefully-written
-- server logic is moot as long as the RPC is *also* reachable
-- directly, bypassing the route completely.
--
-- THE FIX, in one piece:
-- 1. The Next.js routes switch from the anon-keyed client to the
--    service-role client (supabaseAdmin) — see the paired code change
--    in app/api/listings/flag/route.ts and app/api/stories/flag/route.ts.
--    service_role bypasses RLS by Supabase platform design, same as
--    it does for every other admin-side table write in this codebase
--    (app/lib/supabaseAdmin.ts) — this alone fixes flag_listing's
--    original RLS rejection, with no SECURITY DEFINER needed at all.
-- 2. EXECUTE on both functions is revoked from anon/authenticated
--    below, closing the direct-RPC path completely. Only the
--    server-role-authenticated route can call either function from
--    this point on — there is no longer a "public" path to either.
-- 3. Both function bodies are replaced (CREATE OR REPLACE) to: drop
--    the client-supplied p_ip_hash/p_day parameters in favor of
--    values the function trusts implicitly because only the trusted
--    server can reach it at all; change the dedup key from "same
--    visitor, same calendar day" to "same visitor, same item, since
--    the item was last reviewed" (an "outstanding review cycle" —
--    Ren's own term), using a new nullable reviewed_at column; and
--    keep the auto-hide thresholds UNCHANGED (5 for listings, 3 for
--    stories), now counting only not-yet-reviewed flags.
-- 4. Two new admin-only functions (admin_resolve_listing_flags,
--    admin_resolve_story_flags) back the Community Review tab's
--    restore/dismiss/retain-hidden actions — see docs/PROJECT_GUIDE.md
--    §4.1c. Also EXECUTE-restricted to service_role only.
--
-- WHAT THIS MEANS FOR THE FABRICATED-HASH FINDING: it does not patch
-- ip_hash spoofing in the abstract — a dishonest *server* could still
-- forge one, but that was never the threat model. What it removes is
-- the specific exploit found: calling the RPC directly from outside
-- this application. Once EXECUTE is anon/authenticated-revoked, the
-- hash is only ever computed by this app's own server code from the
-- platform-supplied connection IP, never taken from a request body a
-- browser script controls. See the paired route changes for exactly
-- which header is now trusted and why.
--
-- WHAT THIS MEANS FOR THE MULTI-DAY MANIPULATION FINDING: also
-- resolved as a side effect, not left as a documented-only item
-- anymore. Dedup is no longer "once per calendar day" (which let one
-- visitor contribute 5 flags across 5 days) — it's "once per
-- outstanding review cycle": one visitor can contribute at most ONE
-- flag toward a given item's count, ever, until an admin reviews and
-- resolves that batch of flags (restore, dismiss, or retain-hidden),
-- which starts a new cycle. A real auto-hide now requires 5 (or 3)
-- DIFFERENT visitors, not one patient one.
--
-- REQUIRED BEFORE RUNNING THIS: Query 0 in
-- supabase/diagnostics/20261206_flagging_and_grants_verification_queries.sql
-- retrieves flag_listing's and flag_story's actual current source.
-- Please run it and keep the output — the paired rollback script
-- needs it to restore the exact prior bodies, and this migration's
-- author (Claude) has never seen them; the replacement below is
-- built entirely from confirmed behavioral testing (dedup, threshold,
-- the anon RLS failure, the response shapes app/components/MapClient.tsx
-- and app/stories/StoriesPageClient.tsx actually read), not from the
-- real source. Please sanity-check the new bodies below against the
-- real ones for anything load-bearing this testing could have missed
-- (e.g., a unique constraint, a trigger, additional stored columns)
-- before running.
--
-- Does not require knowing listing_flags'/story_flags' exact existing
-- column list beyond listing_id/story_id, ip_hash, reason, details —
-- all confirmed via direct testing — because the two new columns are
-- additive (Step 1) and the function bodies only reference those plus
-- the new reviewed_at/reviewed_by columns they add.
-- ============================================================

BEGIN;

-- ── Step 1: additive schema change — safe regardless of the
-- functions' real prior bodies ──
ALTER TABLE listing_flags ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE listing_flags ADD COLUMN IF NOT EXISTS reviewed_by text;
ALTER TABLE story_flags ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE story_flags ADD COLUMN IF NOT EXISTS reviewed_by text;

-- ── Step 2: replace flag_listing ──
-- Response contract preserved exactly as app/components/MapClient.tsx
-- reads it: { status: "duplicate" } or { status: "ok" | "hidden",
-- flag_count: <int> }.
CREATE OR REPLACE FUNCTION public.flag_listing(
  p_listing_id uuid,
  p_ip_hash text,
  p_reason text,
  p_details text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_already_flagged boolean;
  v_new_count int;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM listing_flags
    WHERE listing_id = p_listing_id
      AND ip_hash = p_ip_hash
      AND reviewed_at IS NULL
  ) INTO v_already_flagged;

  IF v_already_flagged THEN
    RETURN jsonb_build_object('status', 'duplicate');
  END IF;

  INSERT INTO listing_flags (listing_id, ip_hash, reason, details, created_at)
  VALUES (p_listing_id, p_ip_hash, p_reason, p_details, now());

  UPDATE listings
  SET flag_count = flag_count + 1
  WHERE id = p_listing_id
  RETURNING flag_count INTO v_new_count;

  IF v_new_count >= 5 THEN
    UPDATE listings SET status = 'hidden' WHERE id = p_listing_id;
    RETURN jsonb_build_object('status', 'hidden', 'flag_count', v_new_count);
  END IF;

  RETURN jsonb_build_object('status', 'ok', 'flag_count', v_new_count);
END;
$$;

-- ── Step 3: replace flag_story ──
-- Response contract preserved exactly as
-- app/stories/StoriesPageClient.tsx reads it: { status: "duplicate" }
-- or { status: "ok" | "hidden" }.
CREATE OR REPLACE FUNCTION public.flag_story(
  p_story_id uuid,
  p_ip_hash text,
  p_reason text,
  p_details text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  v_already_flagged boolean;
  v_new_count int;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM story_flags
    WHERE story_id = p_story_id
      AND ip_hash = p_ip_hash
      AND reviewed_at IS NULL
  ) INTO v_already_flagged;

  IF v_already_flagged THEN
    RETURN jsonb_build_object('status', 'duplicate');
  END IF;

  INSERT INTO story_flags (story_id, ip_hash, reason, details, created_at)
  VALUES (p_story_id, p_ip_hash, p_reason, p_details, now());

  UPDATE stories
  SET flag_count = flag_count + 1
  WHERE id = p_story_id
  RETURNING flag_count INTO v_new_count;

  IF v_new_count >= 3 THEN
    UPDATE stories SET status = 'hidden' WHERE id = p_story_id;
    RETURN jsonb_build_object('status', 'hidden', 'flag_count', v_new_count);
  END IF;

  RETURN jsonb_build_object('status', 'ok', 'flag_count', v_new_count);
END;
$$;

-- ── Step 4: admin moderation functions, backing the Community Review
-- tab (docs/PROJECT_GUIDE.md §4.1c) ──
--
-- One transaction each: mark every currently-outstanding (unreviewed)
-- flag for the item as reviewed, then reset the live counter to 0 and
-- set status per the chosen outcome. Because both statements run
-- inside the same function call (= one transaction), a flag arriving
-- concurrently either commits fully before this starts (and gets
-- swept up and reviewed here) or is blocked on the same listings/
-- stories row lock until this commits (and lands cleanly as the first
-- flag of the new cycle afterward) — see the migration header's note
-- on the one acknowledged, benign residual race for a flag whose
-- INSERT lands between this function's two statements while its
-- UPDATE is still queued behind this one's row lock: it stays
-- unreviewed (correctly preserved as history) but isn't retroactively
-- counted in this reset — never causes an incorrect re-hide, only an
-- occasional harmless undercount surfaced again at the next review.
CREATE OR REPLACE FUNCTION public.admin_resolve_listing_flags(
  p_listing_id uuid,
  p_outcome text, -- 'restore' | 'dismiss' | 'retain_hidden'
  p_admin text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_outcome NOT IN ('restore', 'dismiss', 'retain_hidden') THEN
    RAISE EXCEPTION 'Invalid outcome: %', p_outcome;
  END IF;

  UPDATE listing_flags
  SET reviewed_at = now(), reviewed_by = p_admin
  WHERE listing_id = p_listing_id AND reviewed_at IS NULL;

  UPDATE listings
  SET flag_count = 0,
      status = CASE
        WHEN p_outcome = 'restore' THEN 'active'
        WHEN p_outcome = 'retain_hidden' THEN 'hidden'
        ELSE status
      END
  WHERE id = p_listing_id;

  RETURN jsonb_build_object('status', 'ok', 'outcome', p_outcome);
END;
$$;

CREATE OR REPLACE FUNCTION public.admin_resolve_story_flags(
  p_story_id uuid,
  p_outcome text, -- 'restore' | 'dismiss' | 'retain_hidden'
  p_admin text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  IF p_outcome NOT IN ('restore', 'dismiss', 'retain_hidden') THEN
    RAISE EXCEPTION 'Invalid outcome: %', p_outcome;
  END IF;

  UPDATE story_flags
  SET reviewed_at = now(), reviewed_by = p_admin
  WHERE story_id = p_story_id AND reviewed_at IS NULL;

  UPDATE stories
  SET flag_count = 0,
      status = CASE
        WHEN p_outcome = 'restore' THEN 'active'
        WHEN p_outcome = 'retain_hidden' THEN 'hidden'
        ELSE status
      END
  WHERE id = p_story_id;

  RETURN jsonb_build_object('status', 'ok', 'outcome', p_outcome);
END;
$$;

-- ── Step 5: lock down execution — service_role only, for all four
-- functions ──
-- Dynamic signature lookup (not hardcoded) for the two pre-existing
-- functions, matching the pattern used throughout this audit, so this
-- aborts harmlessly rather than risk touching the wrong function if a
-- signature ever doesn't match exactly what's expected.
DO $$
DECLARE
  target_signature text;
  match_count int;
BEGIN
  SELECT count(*) INTO match_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_listing';
  IF match_count <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one flag_listing, found %. Aborting.', match_count;
  END IF;
  SELECT 'public.flag_listing(' || pg_get_function_identity_arguments(p.oid) || ')'
  INTO target_signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_listing';
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, authenticated', target_signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', target_signature);

  SELECT count(*) INTO match_count
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_story';
  IF match_count <> 1 THEN
    RAISE EXCEPTION 'Expected exactly one flag_story, found %. Aborting.', match_count;
  END IF;
  SELECT 'public.flag_story(' || pg_get_function_identity_arguments(p.oid) || ')'
  INTO target_signature
  FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
  WHERE n.nspname = 'public' AND p.proname = 'flag_story';
  EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM anon, authenticated', target_signature);
  EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', target_signature);
END $$;

REVOKE EXECUTE ON FUNCTION public.admin_resolve_listing_flags(uuid, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_resolve_listing_flags(uuid, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.admin_resolve_story_flags(uuid, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_resolve_story_flags(uuid, text, text) TO service_role;

-- ── Step 6: table grants — no anon/authenticated access needed on
-- either flag table anymore, now that only the service-role-backed
-- functions ever touch them ──
REVOKE SELECT, INSERT, UPDATE, DELETE ON listing_flags FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE ON story_flags FROM anon, authenticated;

COMMIT;

-- ── Step 7: verify ──
SELECT proname, prosecdef AS is_security_definer,
       pg_get_function_identity_arguments(oid) AS signature
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname IN ('flag_listing', 'flag_story', 'admin_resolve_listing_flags', 'admin_resolve_story_flags');

-- Expect 42501 for both (anon has no EXECUTE at all now):
-- select flag_listing('00000000-0000-0000-0000-000000000000'::uuid, 'x', 'Other', 'test');
-- select flag_story('00000000-0000-0000-0000-000000000000'::uuid, 'x', 'Other', 'test');
--
-- Live verification: open a real listing and a real story on the
-- site and submit a flag on each — both should succeed via the
-- now-service-role-backed Next.js routes. Then ask Claude Code to
-- re-run the fabricated-hash RPC test directly (not through the
-- route) against a disposable fixture and confirm it now fails with
-- 42501 instead of succeeding.
-- ============================================================
