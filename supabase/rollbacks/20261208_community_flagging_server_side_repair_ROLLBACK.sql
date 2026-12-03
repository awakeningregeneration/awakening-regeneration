-- ============================================================
-- ROLLBACK for supabase/migrations/20261208_community_flagging_server_side_repair.sql.
-- FINALIZED 2026-12-07 against Query 0's real captured output —
-- the function bodies below are pasted verbatim from the live
-- catalog (not reconstructed from behavioral testing), so this is
-- now a genuine, exact restoration, not the honest-placeholder
-- version from the prior draft.
--
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
--
-- Table-level grants (listing_flags/story_flags) are now ALSO proven
-- exact — Query 2, run 2026-12-07, confirmed the true original grant
-- was all seven of SELECT/INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/
-- TRIGGER on both tables, restored exactly below.
--
-- ONE REMAINING IMPRECISION, stated plainly: the exact EXECUTE grants
-- each original function held (which roles, via which ACL entries)
-- were never read directly from the catalog (that requires Query 6,
-- requested but not yet returned — see the diagnostics file). The
-- GRANTs below restore EXECUTE to anon AND authenticated on every
-- restored function, which matches confirmed BEHAVIOR (anon could
-- reach the live flag_listing and flag_story before this migration;
-- `authenticated` sessions don't exist as a distinct real pathway
-- anywhere in this codebase, so granting it back alongside anon is
-- the same safe default pattern used throughout this audit) — not
-- independently proven against the catalog the way the function
-- bodies below are. Run Query 6 and compare before relying on this
-- for anything beyond "flagging works for anon again."
-- ============================================================

BEGIN;

-- ── Reverse Step 7: restore anon/authenticated table access.
-- Confirmed via Query 2 (2026-12-07): the true original grant on
-- both tables was all seven of SELECT, INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES, TRIGGER — restoring exactly that, proven
-- against the real catalog, not assumed. ──
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listing_flags TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON story_flags TO anon, authenticated;

-- ── Reverse Step 5/6: drop the admin moderation functions this
-- migration added ──
DROP FUNCTION IF EXISTS public.admin_resolve_listing_flags(uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_resolve_story_flags(uuid, text, text);

-- ── Reverse Step 2/3/4: drop the new flag_listing/flag_story,
-- restore the exact original bodies (verbatim from Query 0) ──
DROP FUNCTION IF EXISTS public.flag_listing(uuid, text, text, text);
DROP FUNCTION IF EXISTS public.flag_story(uuid, text, text, text);

-- Original 4-argument flag_listing overload (the dead one — restored
-- for true exactness; it was never reachable by any real request
-- before this migration either, since nothing calls it with only
-- these 4 named parameters, but it existed, so it's restored).
CREATE OR REPLACE FUNCTION public.flag_listing(p_listing_id uuid, p_ip_hash text, p_reason text DEFAULT NULL::text, p_details text DEFAULT NULL::text)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
declare
  new_count integer;
begin
  insert into listing_flags (listing_id, ip_hash, day, reason, details)
  values (p_listing_id, p_ip_hash, current_date, p_reason, p_details);

  update listings
  set flag_count = flag_count + 1
  where id = p_listing_id
  returning flag_count into new_count;

  if new_count >= 5 then
    update listings
    set status = 'hidden'
    where id = p_listing_id;
  end if;

  return json_build_object(
    'success', true,
    'flag_count', new_count,
    'hidden', new_count >= 5
  );

exception
  when unique_violation then
    return json_build_object(
      'success', false,
      'message', 'You already flagged this listing today.'
    );
end;
$function$;

-- Original 5-argument flag_listing overload (the one every real
-- request actually reached before this migration).
CREATE OR REPLACE FUNCTION public.flag_listing(p_listing_id uuid, p_ip_hash text, p_day date, p_reason text, p_details text)
 RETURNS json
 LANGUAGE plpgsql
AS $function$
declare
  new_count integer;
  already_flagged boolean;
begin

  -- check if this IP already flagged today
  select exists (
    select 1
    from listing_flags
    where listing_id = p_listing_id
      and ip_hash = p_ip_hash
      and day = p_day
  ) into already_flagged;

  if already_flagged then
    return json_build_object(
      'status', 'duplicate',
      'message', 'You already flagged this listing today.'
    );
  end if;

  -- insert new flag
  insert into listing_flags (listing_id, ip_hash, day, reason, details)
  values (p_listing_id, p_ip_hash, p_day, p_reason, p_details);

  -- increment flag count
  update listings
  set flag_count = flag_count + 1
  where id = p_listing_id
  returning flag_count into new_count;

  -- hide listing if 5+ flags
  if new_count >= 5 then
    update listings
    set status = 'hidden'
    where id = p_listing_id;
  end if;

  return json_build_object(
    'status', 'ok',
    'flag_count', new_count
  );

end;
$function$;

-- Original flag_story (already SECURITY DEFINER with search_path
-- pinned — restored exactly as captured, including both).
CREATE OR REPLACE FUNCTION public.flag_story(p_story_id uuid, p_ip_hash text, p_day date, p_reason text, p_details text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_flag_count integer;
  v_status text;
begin
  -- Isolated sub-block: if this ip_hash already flagged this story (ever —
  -- the unique constraint from Stage 1 has no day component), the unique
  -- violation is caught here and rolled back on its own, without aborting
  -- the rest of the function.
  begin
    insert into story_flags (story_id, ip_hash, day, reason, details)
    values (p_story_id, p_ip_hash, p_day, p_reason, p_details);
  exception
    when unique_violation then
      select flag_count, status into v_flag_count, v_status
      from stories where id = p_story_id;
      return jsonb_build_object('status', 'duplicate', 'flag_count', v_flag_count);
  end;

  update stories
  set flag_count = flag_count + 1,
      status = case when flag_count + 1 >= 3 then 'hidden' else status end
  where id = p_story_id
  returning flag_count, status into v_flag_count, v_status;

  return jsonb_build_object('status', v_status, 'flag_count', v_flag_count);
end;
$function$;

-- Restore EXECUTE to anon/authenticated on all three restored
-- functions — see this file's header for the one remaining
-- imprecision (exact ACL not independently re-verified via Query 6).
GRANT EXECUTE ON FUNCTION public.flag_listing(uuid, text, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flag_listing(uuid, text, date, text, text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.flag_story(uuid, text, date, text, text) TO anon, authenticated;

-- ── Reverse Step 1: drop the new columns ──
-- Only safe once nothing still reads them — confirm the Community
-- Review tab is also rolled back or disabled first, and export
-- reviewed_at/reviewed_by history first if it matters; dropping these
-- loses it permanently.
ALTER TABLE listing_flags DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE listing_flags DROP COLUMN IF EXISTS reviewed_by;
ALTER TABLE story_flags DROP COLUMN IF EXISTS reviewed_at;
ALTER TABLE story_flags DROP COLUMN IF EXISTS reviewed_by;

COMMIT;
-- ============================================================
