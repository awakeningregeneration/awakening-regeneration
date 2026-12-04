-- ============================================================
-- Phase B: the geographic illumination layer, plus the two
-- foundational fixes from Phase A's live verification findings.
-- NOT YET APPLIED. Written and fully tested against a local,
-- disposable Postgres+PostGIS+PostgREST stack seeded with synthetic
-- data only (never production data) — see
-- docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md for the full design and
-- this migration's measured results. Paired app code (already
-- written, build-verified, not yet deployed): the GET/POST handlers
-- in app/api/listings/route.ts now use the service-role client where
-- this migration requires it; three new route handlers
-- (app/api/map/illumination, app/api/listings/[id],
-- app/api/search) call the new functions below; MapClient/
-- MapPageClient gain a feature-flagged illumination path with the
-- existing behavior fully preserved when the flag is off.
--
-- ============================================================
-- FOUNDATIONAL FIX #1 (Phase A verification, Finding 1): direct
-- Supabase REST access, using the public anon key, currently bypasses
-- every field restriction this project has built at the application
-- layer. Confirmed live: a raw `GET .../rest/v1/listings?select=...`
-- call returns steward_email (even for real stewards who set
-- no_public_email=true), outreach_notes, bounce_info, and
-- manual_outreach_at in full, for every row, because `anon` still
-- holds table-level SELECT on `listings` — a grant that was
-- legitimate and load-bearing when this audit was first done (the
-- public map's own read path used it), but is no longer the only way
-- to serve that need now that the app can use the service-role
-- client instead, the same way every other sensitive table in this
-- project already does.
--
-- Fix: REVOKE SELECT entirely (Step 1 below). INSERT is deliberately
-- left untouched — the public `/submit` flow's write path has never
-- had its RLS behavior independently verified, and this migration
-- does not touch it. The app code's own insert-then-read pattern was
-- restructured (not touched here) to no longer depend on anon SELECT
-- at all — see app/api/listings/route.ts.
--
-- FOUNDATIONAL FIX #2 (Phase A verification, Finding 2): confirmed
-- live, `/api/listings?state=Washington` and `?state=California`
-- were both served Oregon's cached response — Next.js's Netlify
-- runtime was not varying the CDN cache by the `state` query string.
-- This is an application-code fix (`export const dynamic =
-- "force-dynamic"` added to app/api/listings/route.ts, matching the
-- pattern already used correctly on the count endpoint), not a
-- database change — included here in the write-up for completeness,
-- not as a SQL step. It cannot be verified locally (no CDN layer in
-- dev) and must be confirmed against a real Netlify deploy.
-- ============================================================
--
-- ============================================================
-- THE ILLUMINATION LAYER
--
-- Separates "something is here" (cheap, bounded, shown at any zoom)
-- from "here is what it is" (fetched on intentional selection). Three
-- zoom bands, each backed differently:
--   - Band 0 (coarsest — regional/national): a small, periodically-
--     refreshed PRECOMPUTED aggregate table, never a live query. A
--     bounded response size does not imply bounded database work — a
--     live GROUP BY over every active listing, even producing a
--     small output, still costs O(total listings) per cache miss.
--     Measured locally at 100,611 synthetic listings: a live
--     recompute took 72ms and produced 381 cells (31.8KB raw JSON);
--     at today's real 608-listing scale, the same grid produces only
--     18 cells. The precompute removes even that 72ms from the
--     request path entirely for this band.
--   - Band 1 (mid — multi-county/state): a live, GiST-index-bounded
--     grid-snap cluster query over the requested viewport. Measured
--     locally: an Oregon-sized bbox against the full 100,608-row
--     dataset returned in 8ms via a confirmed Bitmap Index Scan (not
--     a sequential scan), producing a 23.6KB response.
--   - Band 2 (finest — city/neighborhood): individual points, capped
--     at a hard row limit (300, tested) with a density fallback — if
--     a viewport's real count exceeds the cap at any zoom, the
--     function reports that explicitly (`exceeded = true`) rather
--     than silently truncating, so the caller can fall back to
--     clustering for that specific view regardless of which band the
--     client thought it was requesting.
--
-- All three bands read from one canonical "illuminated points"
-- source (a listing's primary location plus every row in
-- listing_locations, unioned once) so a multi-location listing is
-- counted exactly once per real geographic point, consistently,
-- everywhere — verified locally against a real 3-location listing:
-- exactly 3 points, no double- or under-counting.
--
-- No function below applies a "hide below N" filter — a cell or
-- point with at least one real listing is never omitted, consistent
-- with inviting participation in sparse regions rather than visually
-- erasing it.
--
-- All four caller-facing functions (illumination_clusters_mid,
-- illumination_points_in_view, get_listing_detail, search_listings)
-- are SECURITY DEFINER with search_path locked to public — required
-- now that `anon` no longer holds direct SELECT on `listings` or
-- `listing_locations` (same fix #1 above); without SECURITY DEFINER,
-- these functions would run as the caller and fail for anon exactly
-- the way flag_listing originally did, for the identical reason —
-- confirmed directly in local testing (they failed with "permission
-- denied for table listings" until this was added, then worked
-- correctly end-to-end via a real anon-scoped PostgREST call).
-- get_listing_detail applies the same no_public_email masking Phase A
-- already enforces at the app layer, now enforced here too so a
-- direct RPC call gets the same protection — the specific lesson
-- Finding 1 forced onto this work, applied proactively this time
-- rather than discovered afterward.
-- ============================================================

BEGIN;

-- ── Foundational fix #1: close the direct-REST exposure ──
REVOKE SELECT ON listings FROM anon, authenticated;

-- ── PostGIS + spatial indexing (§4.2b) ──
CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE listings ADD COLUMN IF NOT EXISTS geom geography
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography) STORED;
CREATE INDEX IF NOT EXISTS listings_geom_gist_idx ON listings USING GIST (geom);

ALTER TABLE listing_locations ADD COLUMN IF NOT EXISTS geom geography
  GENERATED ALWAYS AS (ST_SetSRID(ST_MakePoint(lng, lat), 4326)::geography) STORED;
CREATE INDEX IF NOT EXISTS listing_locations_geom_gist_idx ON listing_locations USING GIST (geom);

-- ── Canonical "illuminated points" source (§4.2g) ──
CREATE OR REPLACE VIEW illumination_points AS
  SELECT id AS listing_id, lng, lat, geom,
         COALESCE(category[1], 'Other') AS category, title
  FROM listings
  WHERE status = 'active'
  UNION ALL
  SELECT ll.listing_id, ll.lng, ll.lat, ll.geom,
         COALESCE(l.category[1], 'Other') AS category, l.title
  FROM listing_locations ll
  JOIN listings l ON l.id = ll.listing_id
  WHERE l.status = 'active';

-- ── Tile-aligned grid snap (§4.2a, §4.2f) — fixed-size grid per
-- band, not a per-request recompute, which is what keeps cluster
-- positions stable across pan/zoom. ──
CREATE OR REPLACE FUNCTION cell_size_for_band(zoom_band int) RETURNS double precision
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE zoom_band
    WHEN 0 THEN 2.0
    WHEN 1 THEN 0.3
    ELSE 0.05
  END;
$$;

CREATE OR REPLACE FUNCTION snap_to_grid(coord double precision, cell_size double precision) RETURNS double precision
LANGUAGE sql IMMUTABLE AS $$
  SELECT floor(coord / cell_size) * cell_size + (cell_size / 2.0);
$$;

-- ── Precomputed coarse aggregate (§4.2i) ──
CREATE TABLE IF NOT EXISTS illumination_coarse_cache (
  cell_lng double precision NOT NULL,
  cell_lat double precision NOT NULL,
  cnt integer NOT NULL,
  dominant_category text,
  PRIMARY KEY (cell_lng, cell_lat)
);

CREATE OR REPLACE FUNCTION refresh_illumination_coarse_cache() RETURNS void
LANGUAGE plpgsql AS $$
BEGIN
  TRUNCATE illumination_coarse_cache;
  INSERT INTO illumination_coarse_cache (cell_lng, cell_lat, cnt, dominant_category)
  SELECT
    snap_to_grid(lng, cell_size_for_band(0)) AS cell_lng,
    snap_to_grid(lat, cell_size_for_band(0)) AS cell_lat,
    count(*) AS cnt,
    (array_agg(category ORDER BY category))[1] AS dominant_category
  FROM illumination_points
  GROUP BY 1, 2;
END;
$$;

-- ── Mid-zoom live cluster query ──
CREATE OR REPLACE FUNCTION illumination_clusters_mid(
  min_lng double precision, min_lat double precision,
  max_lng double precision, max_lat double precision,
  max_cells int DEFAULT 400
) RETURNS TABLE(cell_lng double precision, cell_lat double precision, cnt bigint, dominant_category text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    snap_to_grid(lng, cell_size_for_band(1)) AS cell_lng,
    snap_to_grid(lat, cell_size_for_band(1)) AS cell_lat,
    count(*) AS cnt,
    (array_agg(category ORDER BY category))[1] AS dominant_category
  FROM illumination_points
  WHERE geom && ST_MakeEnvelope(min_lng, min_lat, max_lng, max_lat, 4326)::geography
  GROUP BY 1, 2
  LIMIT max_cells;
$$;

-- ── High-zoom individual points, hard cap + density fallback ──
CREATE OR REPLACE FUNCTION illumination_points_in_view(
  min_lng double precision, min_lat double precision,
  max_lng double precision, max_lat double precision,
  max_points int DEFAULT 300
) RETURNS TABLE(listing_id uuid, lng double precision, lat double precision, title text, category text, exceeded boolean)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  WITH matched AS (
    SELECT ip.listing_id, ip.lng, ip.lat, ip.title, ip.category
    FROM illumination_points ip
    WHERE ip.geom && ST_MakeEnvelope(min_lng, min_lat, max_lng, max_lat, 4326)::geography
    LIMIT max_points + 1
  ),
  total AS (SELECT count(*) AS n FROM matched)
  SELECT m.listing_id, m.lng, m.lat, m.title, m.category, (total.n > max_points) AS exceeded
  FROM matched m, total
  LIMIT max_points;
$$;

-- ── On-demand detail (§3.1's lesson applied proactively) ──
CREATE OR REPLACE FUNCTION get_listing_detail(p_listing_id uuid)
RETURNS TABLE(
  id uuid, title text, description text, website text, address text,
  city text, state text, county text, category text[], practices text[],
  lng double precision, lat double precision, focus text, invitation text,
  status text, flag_count integer, image_url text, steward_email text,
  no_public_email boolean, outreach_status text
)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT
    l.id, l.title, l.description, l.website, l.address,
    l.city, l.state, l.county, l.category, l.practices,
    l.lng, l.lat, l.focus, l.invitation,
    l.status, l.flag_count, l.image_url,
    CASE WHEN l.no_public_email THEN NULL ELSE l.steward_email END AS steward_email,
    l.no_public_email, l.outreach_status
  FROM listings l
  WHERE l.id = p_listing_id AND l.status = 'active';
$$;

-- ── Search ──
CREATE OR REPLACE FUNCTION search_listings(q text, max_results int DEFAULT 25)
RETURNS TABLE(id uuid, title text, city text, state text, category text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT l.id, l.title, l.city, l.state, l.category
  FROM listings l
  WHERE l.status = 'active' AND l.title ILIKE '%' || q || '%'
  LIMIT max_results;
$$;

-- ── Lights counter ──
-- Found during this migration's own pre-deploy review, not after a
-- break: GET /api/listings/count ran `.from("listings").select("*",
-- {count:"exact", head:true})` against the ANON client — a head-mode
-- count still requires SELECT on the underlying table as far as
-- PostgREST/Postgres are concerned (it's still `SELECT count(*) FROM
-- listings ...` under the hood; `head: true` only suppresses the
-- response body, not the grant requirement). Revoking anon's SELECT
-- on `listings` without this function would have silently broken the
-- public lights counter the moment this migration applied — a count
-- is low-sensitivity, but it still gets its own narrow function
-- instead of being carved out of the REVOKE, to keep "no direct anon
-- table access" an actual invariant rather than one with a quiet
-- exception.
CREATE OR REPLACE FUNCTION get_active_listings_count()
RETURNS bigint
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT count(*) FROM listings WHERE status = 'active';
$$;

-- ── Grants ──
REVOKE EXECUTE ON FUNCTION illumination_clusters_mid(double precision,double precision,double precision,double precision,int) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION illumination_points_in_view(double precision,double precision,double precision,double precision,int) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_listing_detail(uuid) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION search_listings(text,int) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION refresh_illumination_coarse_cache() FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION get_active_listings_count() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION illumination_clusters_mid(double precision,double precision,double precision,double precision,int) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION illumination_points_in_view(double precision,double precision,double precision,double precision,int) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION get_listing_detail(uuid) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION search_listings(text,int) TO anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION refresh_illumination_coarse_cache() TO service_role;
GRANT EXECUTE ON FUNCTION get_active_listings_count() TO anon, authenticated, service_role;

-- ── Permission correction (found during pre-apply review, closed here
-- rather than after COMMIT): this project's Supabase instance runs
-- `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES/FUNCTIONS TO
-- anon, authenticated, service_role` for the role that creates new
-- objects (confirmed directly in the real production database dump,
-- and independently reproduced locally against a database configured
-- with that exact rule) — so every CREATE TABLE/VIEW/FUNCTION above
-- already carries the FULL privilege set for anon/authenticated the
-- instant it's created, before any REVOKE/GRANT statement below runs.
-- `REVOKE ... FROM PUBLIC` does not undo this: the default rule
-- grants directly to anon/authenticated by name, not through PUBLIC,
-- so revoking from PUBLIC leaves the named-role grant untouched —
-- confirmed directly (anon retained EXECUTE on
-- refresh_illumination_coarse_cache() after a PUBLIC-only revoke, and
-- INSERT/UPDATE/DELETE/TRUNCATE on illumination_coarse_cache,
-- in local testing against the reproduced rule).
--
-- Scoped to exactly the two objects where this created a real gap
-- between intended and actual state. The four functions granted
-- EXECUTE above (illumination_clusters_mid, illumination_points_in_view,
-- get_listing_detail, search_listings) and get_active_listings_count()
-- already intend "anon, authenticated, service_role all get EXECUTE"
-- — the same thing the default rule already grants — so there is no
-- gap there and nothing further is needed for them.
REVOKE EXECUTE ON FUNCTION refresh_illumination_coarse_cache() FROM anon, authenticated;

-- illumination_coarse_cache: SELECT is safe for anon/authenticated by
-- content (every column is a cluster aggregate — cell centroid,
-- count, dominant category — never a raw listing field), but nothing
-- else should be. REVOKE ALL first strips the inherited default set
-- (INSERT/UPDATE/DELETE/TRUNCATE/REFERENCES/TRIGGER) before granting
-- back exactly SELECT, rather than layering a GRANT on top of
-- whatever the default already left in place.
REVOKE ALL ON illumination_coarse_cache FROM PUBLIC, anon, authenticated;
GRANT SELECT ON illumination_coarse_cache TO anon, authenticated;

-- illumination_points: never meant to be queried directly — both
-- illumination_clusters_mid and illumination_points_in_view read it
-- as SECURITY DEFINER (running as the function owner, not the
-- caller), so anon/authenticated need no grant on it at all. Without
-- this, the same default-privileges rule leaves anon/authenticated
-- with a direct, ungoverned SELECT on it (confirmed: a raw
-- `SELECT * FROM illumination_points` succeeded for anon in local
-- testing before this revoke), reachable via Supabase's Data API
-- exactly like any other table or view with a SELECT grant,
-- bypassing the functions' query shape entirely. INSERT/UPDATE/
-- DELETE/TRUNCATE are also present by the same default mechanism,
-- but fail regardless of any grant — confirmed directly — because
-- this view's UNION ALL definition is not automatically updatable in
-- Postgres; REVOKE ALL removes the privilege bits anyway, rather than
-- relying on that incidental, unrelated protection to hold.
REVOKE ALL ON illumination_points FROM PUBLIC, anon, authenticated;

COMMIT;

-- ── Populate the coarse cache for the first time (not inside the
-- transaction above — safe to run immediately after) ──
SELECT refresh_illumination_coarse_cache();

-- ── Verify ──
SELECT count(*) AS coarse_cells FROM illumination_coarse_cache;
-- Expect 42501 for anon against the base table now:
-- select count(*) from listings; -- as anon, via direct REST
-- Expect success for anon against the new functions:
-- select * from illumination_clusters_mid(-124.5, 42.0, -120.5, 46.0);
--
-- The periodic refresh of refresh_illumination_coarse_cache() reuses
-- the existing Netlify scheduled-function pattern (see
-- netlify/functions/) rather than a new service:
-- netlify/functions/illumination-cache-refresh.mts, scheduled hourly
-- via its own `config.schedule`. REMAINING MANUAL STEP, not
-- automatable from here: confirming it actually fires post-deploy —
-- Netlify registers a function's schedule from its `config` export at
-- deploy time, so this can only be confirmed once deployed.
-- ============================================================
