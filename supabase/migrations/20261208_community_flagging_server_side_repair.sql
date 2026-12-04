-- ============================================================
-- Community flagging — full repair, revised approach (2026-12-07),
-- FULLY RECONCILED AGAINST THE REAL CATALOG (2026-12-07, Query 0-6,
-- all seven returned and reconciled — nothing left open).
-- NOT YET APPLIED. Supersedes and replaces both
-- 20261206_flag_listing_security_definer_fix.sql and
-- 20261207_revoke_listing_flags_grant_after_repair.sql (deleted —
-- neither was ever applied, so nothing is lost by retiring them).
--
-- WHY THE APPROACH CHANGED (unchanged from the prior draft — see
-- git history for the full version): making flag_listing SECURITY
-- DEFINER would only have brought it up to flag_story's own level,
-- and flag_story's "working" path was found to be directly callable
-- with a fabricated ip_hash, bypassing dedup. Revised instead to:
-- route both functions through the service-role client only, revoke
-- EXECUTE from anon/authenticated entirely, and move dedup from
-- "same calendar day" to "same outstanding review cycle."
--
-- WHAT QUERY 0/1 CHANGED, CONCRETELY — three real findings this
-- audit did not know before, each handled below rather than assumed
-- away:
--
-- 1. flag_listing EXISTS AS TWO SEPARATE OVERLOADS in the live
--    database, not one:
--      (a) flag_listing(p_listing_id uuid, p_ip_hash text,
--          p_reason text DEFAULT NULL, p_details text DEFAULT NULL)
--          — 4 arguments, no p_day at all. Inserts with
--          day = current_date computed inside the function; relies
--          on a database-level UNIQUE constraint (catches
--          unique_violation) for dedup, not an explicit check;
--          returns {success, flag_count, hidden} — a DIFFERENT
--          response shape than app/components/MapClient.tsx reads
--          ({status, flag_count}). Confirmed DEAD CODE: no call site
--          anywhere in this codebase sends only (listingId, reason,
--          details) — the one real call site always sends p_day —
--          so PostgREST's overload resolution (by parameter-name
--          set) never routes a real request here. An old,
--          abandoned first draft, left in place.
--      (b) flag_listing(p_listing_id uuid, p_ip_hash text,
--          p_day date, p_reason text, p_details text) — 5 arguments
--          — THIS is the one every real request actually reaches
--          (confirmed: its {status, flag_count} shape is the one
--          app/components/MapClient.tsx reads, and it's the one the
--          current app/api/listings/flag/route.ts calls by name).
--          SECURITY INVOKER (confirmed via Query 1) — matches the
--          root-cause diagnosis exactly: runs as the caller (anon),
--          hits listing_flags' RLS policy.
--    Both are dropped below and replaced with exactly ONE new
--    flag_listing, removing the dead overload entirely rather than
--    leaving obsolete, differently-shaped code sitting in the
--    catalog (the same "don't leave obsolete/contradictory code"
--    principle this audit has applied to migration files, now
--    applied to functions).
--
-- 2. flag_story is ALREADY SECURITY DEFINER WITH search_path ALREADY
--    PINNED TO 'public' (confirmed via Query 0's full source and
--    Query 1's catalog flags) — this audit's assumption that it
--    "already works, just not hardened the same way as the planned
--    flag_listing fix" was already fully correct on the first count
--    and had nothing left to add on the second; no separate hardening
--    step was ever needed here. Its real vulnerability was never its
--    SECURITY DEFINER configuration — it was being directly
--    EXECUTE-able at all, which this migration closes the same way
--    for both functions.
--
-- 3. flag_story's real body catches `unique_violation` on its
--    INSERT — proof a UNIQUE constraint exists on story_flags. Query
--    5 (run 2026-12-07) found both real constraints, and both are
--    now explicitly dropped and replaced in Step 2 below:
--    `listing_flags_listing_id_ip_hash_day_key` UNIQUE(listing_id,
--    ip_hash, day), and — a genuine surprise —
--    `story_flags_story_ip_unique` UNIQUE(story_id, ip_hash), with NO
--    day component at all. That means stories were never actually
--    exposed to the multi-day manipulation vector §4.1b describes —
--    a given visitor could only ever flag a given story once, full
--    stop — only to the separate fabricated-hash vector this
--    migration closes. Both stale constraints are replaced with a
--    partial unique index scoped to the new semantics (one
--    outstanding flag per visitor per item, enforced at the database
--    level, not just in the function's own SELECT EXISTS check) —
--    see Step 2's full rationale, including the concurrency bug this
--    closes that the application-level check alone couldn't.
--    This also resolves what would otherwise have needed a separate
--    "does any NOT NULL column lack a default" check (the originally
--    planned Query 4): both confirmed real INSERTs populate exactly
--    (listing_id/story_id, ip_hash, day, reason, details) and nothing
--    else, and both succeed today in production — proving no other
--    column on either table can be NOT NULL without a default. The
--    new bodies below keep populating `day` (as CURRENT_DATE) for
--    exactly this reason: it costs nothing, and it sidesteps ever
--    needing to know that column's nullability.
--
-- WHAT QUERY 2 AND QUERY 4 THEN CONFIRMED (2026-12-07, second
-- reconciliation pass) — both received and resolved:
--
-- 4. Query 2 (run directly against the catalog) found that
--    listing_flags and story_flags grant anon/authenticated all
--    SEVEN of SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES,
--    TRIGGER — not just the four this audit could see through the
--    REST API alone. The original draft of this migration only
--    revoked four; Step 8 below now revokes all seven, explicitly
--    named, now provably exact rather than a partial, best-effort
--    guess. The same finding applies to every other table in this
--    database — see 20261205_revoke_anon_authenticated_grants_audit.sql,
--    updated the same way in this pass.
-- 5. Query 4 (columns) confirmed exactly what point 3 above already
--    deduced from the real INSERT statements: both tables have
--    `day date NOT NULL` (no default), `reason text NOT NULL`,
--    `details text` nullable, and `created_at timestamptz NOT NULL
--    DEFAULT now()`. Nothing here required changing the function
--    bodies below — they were already written to be compatible
--    (populate `day`, never set `created_at` explicitly) before this
--    confirmation arrived; this is independent proof they're correct,
--    not a correction.
--
-- NOTE ON QUERY 3: the file received under that name was byte-
-- identical to Query 2's result (grants, not RLS policy text) — it
-- appears Query 2's result was saved twice rather than Query 3's own
-- output. Not blocking (Query 3 was always optional/informational —
-- this migration works by changing execution context and grants,
-- never by touching RLS policies), but flagged rather than silently
-- treated as received. Re-run it alone if you want to see what's
-- actually in listing_flags'/story_flags' policies.
--
-- THE FIX, reconciled:
-- 1. The Next.js routes switch from the anon-keyed client to the
--    service-role client (supabaseAdmin) — see app/api/listings/flag/route.ts
--    and app/api/stories/flag/route.ts (already written, deploy together
--    with this migration — the new functions below drop the p_day
--    parameter the OLD route code sent, and old route code sending
--    p_day would no longer match anything).
-- 2. Both flag_listing overloads and the one flag_story are DROPped
--    outright (not CREATE OR REPLACE — the signatures are changing,
--    and this is the cleanest way to remove the dead overload too)
--    and replaced with exactly one new version of each.
-- 3. Dedup moves to "once per outstanding review cycle" via the new
--    nullable reviewed_at column, with a defensive unique_violation
--    fallback (point 3 above). Thresholds unchanged (5 listings / 3
--    stories, per instruction).
-- 4. EXECUTE on both functions is revoked from anon/authenticated —
--    hardcoded to the exact confirmed signatures below now that
--    they're known from the catalog, no dynamic lookup needed.
-- 5. Two new admin-only functions back the Community Review tab's
--    restore/dismiss/retain-hidden actions (docs/PROJECT_GUIDE.md §4.1c).
--
-- NOTHING REMAINS OPEN as of 2026-12-07 (fourth and final
-- reconciliation pass): Query 5 (real constraint names, resolved in
-- Step 2) and Query 6 (exact EXECUTE ACL — PUBLIC, not just
-- anon/authenticated, see the rollback) have both been run and fully
-- reconciled into this file and its paired rollback. No follow-up
-- migration is outstanding from this audit.
-- ============================================================

BEGIN;

-- ── Step 1: additive schema change ──
ALTER TABLE listing_flags ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE listing_flags ADD COLUMN IF NOT EXISTS reviewed_by text;
ALTER TABLE story_flags ADD COLUMN IF NOT EXISTS reviewed_at timestamptz;
ALTER TABLE story_flags ADD COLUMN IF NOT EXISTS reviewed_by text;

-- ── Step 2: reconcile the stale, day/no-review-cycle-aware unique
-- constraints (found via Query 5, run 2026-12-07) with the new
-- review-cycle dedup model ──
--
-- Query 5 found the real constraints: listing_flags has
-- `listing_flags_listing_id_ip_hash_day_key` UNIQUE(listing_id,
-- ip_hash, day) — exactly the per-day scoping the multi-day
-- manipulation finding (§4.1b) described. story_flags has
-- `story_flags_story_ip_unique` UNIQUE(story_id, ip_hash) — NO day
-- component at all, meaning stories were never actually vulnerable
-- to the multi-day vector (a given visitor could only ever flag a
-- given story once, full stop) — only to the separate fabricated-
-- hash vector this whole migration closes. Both are now stale under
-- the new reviewed_at-based dedup and are dropped, replaced with a
-- PARTIAL unique index matching the new semantics exactly: at most
-- one OUTSTANDING (reviewed_at IS NULL) flag per visitor per item.
-- This isn't just cleanup — it closes a real race the application-
-- level dedup check alone can't: two concurrent flag submissions from
-- the same visitor, hitting the SELECT EXISTS check before either
-- commits, would otherwise both insert and double-count. The database
-- now rejects the second one outright (caught by the exception
-- handlers in Step 4/5 below, already written to treat any
-- unique_violation as a duplicate) instead of relying on application
-- logic alone.
ALTER TABLE listing_flags DROP CONSTRAINT IF EXISTS listing_flags_listing_id_ip_hash_day_key;
ALTER TABLE story_flags DROP CONSTRAINT IF EXISTS story_flags_story_ip_unique;

CREATE UNIQUE INDEX IF NOT EXISTS listing_flags_outstanding_visitor_idx
  ON listing_flags (listing_id, ip_hash) WHERE reviewed_at IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS story_flags_outstanding_visitor_idx
  ON story_flags (story_id, ip_hash) WHERE reviewed_at IS NULL;

-- ── Step 3: drop both confirmed existing flag_listing overloads and
-- the one existing flag_story, by their exact real signatures ──
DROP FUNCTION IF EXISTS public.flag_listing(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.flag_listing(uuid, text, date, text, text);
DROP FUNCTION IF EXISTS public.flag_story(uuid, text, date, text, text);

-- ── Step 4: create the one new flag_listing ──
-- Response contract preserved exactly as app/components/MapClient.tsx
-- reads it: { status: "duplicate" } or { status: "ok" | "hidden",
-- flag_count: <int> } — matches the real, confirmed 5-arg body this
-- replaces. `day` is still populated (CURRENT_DATE) though no longer
-- used for dedup — see point 3 above.
CREATE FUNCTION public.flag_listing(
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

  BEGIN
    INSERT INTO listing_flags (listing_id, ip_hash, day, reason, details)
    VALUES (p_listing_id, p_ip_hash, CURRENT_DATE, p_reason, p_details);
  EXCEPTION
    WHEN unique_violation THEN
      -- Defensive fallback for a possible still-present legacy
      -- unique constraint (see migration header, point 3) — never a
      -- hard error, just treated as a duplicate.
      RETURN jsonb_build_object('status', 'duplicate');
  END;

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

-- ── Step 5: create the one new flag_story ──
-- Response contract preserved exactly as the real, confirmed body
-- this replaces returns: { status: 'duplicate', flag_count } or
-- { status: <current status, e.g. 'active' or 'hidden'>, flag_count }
-- — matching exactly what app/stories/StoriesPageClient.tsx reads
-- ({status:"duplicate"} / {status:"hidden"} / anything else treated
-- as plain success). No longer SECURITY DEFINER — now that EXECUTE
-- is revoked from anon/authenticated (Step 7) and only service_role
-- (which already bypasses RLS) can call this, SECURITY DEFINER does
-- no further protective work; removing it is a simplification, not
-- a weakening, and brings both functions to the same, honest
-- SECURITY INVOKER mode.
CREATE FUNCTION public.flag_story(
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
  v_status text;
BEGIN
  SELECT EXISTS (
    SELECT 1 FROM story_flags
    WHERE story_id = p_story_id
      AND ip_hash = p_ip_hash
      AND reviewed_at IS NULL
  ) INTO v_already_flagged;

  IF v_already_flagged THEN
    SELECT flag_count INTO v_new_count FROM stories WHERE id = p_story_id;
    RETURN jsonb_build_object('status', 'duplicate', 'flag_count', v_new_count);
  END IF;

  BEGIN
    INSERT INTO story_flags (story_id, ip_hash, day, reason, details)
    VALUES (p_story_id, p_ip_hash, CURRENT_DATE, p_reason, p_details);
  EXCEPTION
    WHEN unique_violation THEN
      SELECT flag_count INTO v_new_count FROM stories WHERE id = p_story_id;
      RETURN jsonb_build_object('status', 'duplicate', 'flag_count', v_new_count);
  END;

  UPDATE stories
  SET flag_count = flag_count + 1,
      status = CASE WHEN flag_count + 1 >= 3 THEN 'hidden' ELSE status END
  WHERE id = p_story_id
  RETURNING flag_count, status INTO v_new_count, v_status;

  RETURN jsonb_build_object('status', v_status, 'flag_count', v_new_count);
END;
$$;

-- ── Step 6: admin moderation functions, backing the Community Review
-- tab (docs/PROJECT_GUIDE.md §4.1c) — unaffected by the Query 0/1
-- findings, brand new, no prior version to reconcile against ──
--
-- One transaction each: mark every currently-outstanding (unreviewed)
-- flag for the item as reviewed, then reset the live counter to 0 and
-- set status per the chosen outcome. See docs/PROJECT_GUIDE.md §4.1c
-- for the concurrency reasoning (row-locking on the listings/stories
-- row serializes against a flag arriving mid-resolution) and the one
-- acknowledged, benign residual race.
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

-- ── Step 7: lock down execution — service_role only, for all four
-- functions. Hardcoded to the exact confirmed signatures — no
-- dynamic lookup needed now that Query 0/1 removed the ambiguity. ──
REVOKE EXECUTE ON FUNCTION public.flag_listing(uuid, text, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_listing(uuid, text, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.flag_story(uuid, text, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_story(uuid, text, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.admin_resolve_listing_flags(uuid, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_resolve_listing_flags(uuid, text, text) TO service_role;
REVOKE EXECUTE ON FUNCTION public.admin_resolve_story_flags(uuid, text, text) FROM anon, authenticated, PUBLIC;
GRANT EXECUTE ON FUNCTION public.admin_resolve_story_flags(uuid, text, text) TO service_role;

-- ── Step 8: table grants — no anon/authenticated access needed on
-- either flag table anymore. Confirmed via Query 2 (run 2026-12-07):
-- both tables currently grant anon/authenticated all seven of
-- SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER — the
-- same pattern as every other table in this database (see
-- 20261205_revoke_anon_authenticated_grants_audit.sql's own header
-- for why TRUNCATE specifically matters: it isn't subject to RLS at
-- all). Revoking the full confirmed set, not just the four this
-- audit could originally see. ──
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listing_flags FROM anon, authenticated;
REVOKE SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON story_flags FROM anon, authenticated;

COMMIT;

-- ── Step 9: verify ──
SELECT proname, prosecdef AS is_security_definer,
       pg_get_function_identity_arguments(oid) AS signature
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND proname IN ('flag_listing', 'flag_story', 'admin_resolve_listing_flags', 'admin_resolve_story_flags');
-- Expect exactly one row each for flag_listing/flag_story now (the
-- dead 4-arg overload is gone), both prosecdef = false.

-- Expect 42501 for both (anon has no EXECUTE at all now):
-- select flag_listing('00000000-0000-0000-0000-000000000000'::uuid, 'x', 'Other', 'test');
-- select flag_story('00000000-0000-0000-0000-000000000000'::uuid, 'x', 'Other', 'test');
--
-- Live verification: open a real listing and a real story on the
-- site and submit a flag on each — both should succeed via the
-- now-service-role-backed Next.js routes (deployed together with
-- this migration). Then ask Claude Code to re-run the fabricated-hash
-- RPC test directly (not through the route) against a disposable
-- fixture and confirm it now fails with 42501 instead of succeeding.
--
-- Query 5 and Query 6 (diagnostics file) have both now been run and
-- reconciled directly into this file — Step 2 above drops the real,
-- named stale constraints and replaces them with a review-cycle-
-- scoped partial unique index, and the paired rollback restores
-- EXECUTE to PUBLIC (Query 6's confirmed real ACL, not an
-- approximation) rather than just anon/authenticated. No follow-up
-- migration is outstanding from this audit.
-- ============================================================
