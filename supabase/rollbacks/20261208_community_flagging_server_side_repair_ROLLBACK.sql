-- ============================================================
-- ROLLBACK for supabase/migrations/20261208_community_flagging_server_side_repair.sql.
-- FULLY FINALIZED 2026-12-07 against the complete catalog reconciliation
-- (Query 0 through 6, all returned and reconciled) — nothing in this
-- rollback is an assumption or a placeholder:
-- - The function bodies below are pasted verbatim from Query 0's
--   captured output, including the dead 4-arg flag_listing overload.
-- - Table grants (listing_flags/story_flags) restore the exact seven
--   privileges Query 2 confirmed were really there.
-- - The restored unique constraints below use the exact names and
--   column lists Query 5 found in the catalog.
-- - EXECUTE is restored to PUBLIC, not just anon/authenticated — Query
--   6's real ACL output showed the original grant was the Postgres
--   default (EXECUTE granted to PUBLIC on function creation, never
--   revoked), not a narrower anon/authenticated-only grant.
--
-- Kept outside supabase/migrations/ — a contingency script, not a
-- forward migration to run in sequence.
-- ============================================================

BEGIN;

-- ── Reverse Step 8: restore anon/authenticated table access.
-- Confirmed via Query 2 (2026-12-07): the true original grant on
-- both tables was all seven of SELECT, INSERT, UPDATE, DELETE,
-- TRUNCATE, REFERENCES, TRIGGER — restoring exactly that, proven
-- against the real catalog, not assumed. ──
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON listing_flags TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER ON story_flags TO anon, authenticated;

-- ── Reverse Step 6/7: drop the admin moderation functions this
-- migration added ──
DROP FUNCTION IF EXISTS public.admin_resolve_listing_flags(uuid, text, text);
DROP FUNCTION IF EXISTS public.admin_resolve_story_flags(uuid, text, text);

-- ── Reverse Step 3/4/5: drop the new flag_listing/flag_story,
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

-- Restore EXECUTE to PUBLIC on all three restored functions — Query
-- 6's real ACL output showed the original grant was the Postgres
-- default (PUBLIC, i.e. every role, including but not limited to
-- anon/authenticated/service_role), never narrowed to specific
-- roles. Granting to PUBLIC is the exact restoration, not an
-- approximation.
GRANT EXECUTE ON FUNCTION public.flag_listing(uuid, text, text, text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_listing(uuid, text, date, text, text) TO PUBLIC;
GRANT EXECUTE ON FUNCTION public.flag_story(uuid, text, date, text, text) TO PUBLIC;

-- ── Reverse Step 2: restore the original stale unique constraints,
-- drop the new review-cycle-scoped partial unique indexes. Exact
-- names and column lists from Query 5 (2026-12-07). Must run before
-- Reverse Step 1 drops reviewed_at, since the partial indexes
-- reference that column. ──
DROP INDEX IF EXISTS listing_flags_outstanding_visitor_idx;
DROP INDEX IF EXISTS story_flags_outstanding_visitor_idx;

ALTER TABLE listing_flags ADD CONSTRAINT listing_flags_listing_id_ip_hash_day_key UNIQUE (listing_id, ip_hash, day);
ALTER TABLE story_flags ADD CONSTRAINT story_flags_story_ip_unique UNIQUE (story_id, ip_hash);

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
