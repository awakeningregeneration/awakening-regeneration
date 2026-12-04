# Phase B — Deployment Checklist

**Status:** COMPLETE. App code and the database migration are both deployed to production and fully live-verified, as of 2026-12-04. A real permission gap was found and corrected inside the migration's transaction before it was ever applied — see §7. The illumination feature flag remains off; WebGL rendering is not started.
**Date:** 2026-12-09, closed out 2026-12-04 (corrections incorporated along the way: the counter is backward-compatible by design, resolving §3 Step B's earlier inconsistency; the rollback section distinguishes a safe partial rollback from a full one that reopens the privacy exposure; a permission correction to the migration itself, found during pre-apply review — §7).
**Covers:** the two foundational fixes (direct-REST privacy bypass; state-specific CDN caching) and Phase B's database/API layer (illumination endpoints, detail/search endpoints, lights-counter RPC). **Does not cover** the WebGL rendering wiring into `MapClient.tsx` — that's explicitly not started (see `docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md` §6 Phase B, "Outstanding").
**Companion documents:** `docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md` (full design and status), `docs/DATABASE_BACKUP_RECOVERY.md` (backup procedure — **do this first**), `docs/PROJECT_GUIDE.md` §4.1 (tracking table).

---

## 0. Before anything else: back up

**Done, 2026-12-04.** A current production backup exists, is encrypted, and has been restore-tested against a disposable local database (data integrity and permissions both confirmed — see `docs/DATABASE_BACKUP_RECOVERY.md` §3.4). The daily recurring schedule is installed and tested too. See that document for the full record before relying on this for the actual Phase B deployment.

---

## 1. The one rule that makes this safe

**The pre-Phase-B app code and the Phase-B migration's `REVOKE SELECT ON listings` must never be simultaneously live.** Every other combination is safe. Specifically:

- **Currently live in production:** the OLD `/api/listings` GET handler, which reads `listings` using the **anon** client. If the migration (which revokes `anon`'s SELECT on `listings`) is applied before the new app code is deployed, the public listings endpoint — the core of the map and list view — breaks immediately for every visitor.
- **The new app code is safe under both grant states** for everything that actually matters today: GET and POST on `/api/listings` both already avoid depending on `anon` SELECT (GET now uses the service-role client; POST's insert never chains `.select()`, so it only ever needed INSERT, which the migration never touches — verified directly: a plain anon INSERT with no RETURNING still succeeds after the migration; a chained `.select()`/RETURNING would not).
- **The lights counter (`/api/listings/count`) is no longer order-sensitive, by correction.** It previously called a new RPC, `get_active_listings_count()`, that wouldn't exist until the migration ran — meaning it would have broken for however long the gap between app deploy and migration lasted. That asymmetry is exactly what made the original version of this checklist's Step B inconsistent (it told you to confirm the counter "still works exactly as before" at a point where, by this section's own logic, it was expected not to). **Fixed, not just reworded:** the route now tries the new RPC first and falls back to the pre-Phase-B direct count if the RPC doesn't exist yet — verified directly in both states (RPC missing → falls back and returns the correct count; RPC present → uses it, falls back path correctly denied by the grant). The counter now works correctly regardless of which side of the migration you're on.
- **The three brand-new endpoints** (`/api/map/illumination`, `/api/listings/[id]`, `/api/search`) will return errors if hit between app deploy and migration (their RPCs don't exist yet) — but nothing in production traffic calls them (the map's feature flag defaults off, and nothing links to the other two), so this has no user-facing effect either way.

**Conclusion — with the above, nothing user-facing is order-sensitive. Deploy in this order anyway, because it's still the more natural sequence:**
1. Deploy the app code (git push → Netlify auto-deploy).
2. Confirm the deploy is live (Netlify dashboard shows the new deploy published).
3. Apply the database migration once you're ready — promptly is still good practice (it's what makes the three new endpoints functional and gets the counter back onto its primary, RPC-based path), but it is no longer a correctness requirement the way it was before today's fix.

Do **not** apply the migration first — that one ordering constraint is the part that still matters.

---

## 2. Pre-flight verification (already done, listed here for traceability)

- [x] Every other place in the codebase that reads `listings` was checked (not assumed) to confirm it already uses the service-role client or an RPC — `grep`'d across `app/`, `netlify/functions/`: every call site outside `/api/listings` and `/api/listings/count` already uses `supabaseAdmin`.
- [x] The lights-counter gap above was found during this review (not after a break) and fixed: `get_active_listings_count()` added to the migration, `app/api/listings/count/route.ts` updated to call it.
- [x] All four `SECURITY DEFINER` functions (`illumination_clusters_mid`, `illumination_points_in_view`, `get_listing_detail`, `search_listings`) plus the new `get_active_listings_count()` re-verified end-to-end against a fresh local Postgres+PostGIS instance running the **exact, current** migration file: `anon` succeeds through each function, `anon` is correctly denied direct `SELECT` on the raw table, `anon` plain INSERT (no RETURNING) still succeeds, `EXECUTE` is revoked from `PUBLIC` and granted only to `anon`/`authenticated`/`service_role` as intended. Local verification environment torn down afterward (no processes or databases left running).
- [x] `search_listings` confirmed parameterized (uses the SQL function's typed arguments, not string concatenation) — no injection surface from the `q` input.
- [x] Every `SECURITY DEFINER` function sets `search_path = public` explicitly (prevents a search-path-hijacking attack against a definer-rights function — the same class of bug this project already fixed once, in `flag_listing`).
- [x] Clarified and fixed the CDN-caching question (§4 below) — the earlier fix was incomplete; it's now actually correct.
- [x] **(2026-12-04 correction)** Lights counter made backward-compatible: tries `get_active_listings_count()`, falls back to the pre-Phase-B direct count if the RPC doesn't exist. Verified directly in both states against a local database — pre-migration (RPC missing, grant present): falls back correctly; post-migration (RPC present, grant revoked): uses the RPC, fallback path correctly denied.
- [x] **(2026-12-04 correction)** Restore procedure verified end-to-end against disposable local databases — extensions (`CREATE EXTENSION postgis` must run *before* `pg_restore`, found by direct test), RLS (policy correctly captured and restored), table/function grants (confirmed `anon`'s revoked `SELECT` stays revoked through a restore; `EXECUTE` grants on every `SECURITY DEFINER` function come back correctly). Full detail: `docs/DATABASE_BACKUP_RECOVERY.md` §3.
- [x] **(2026-12-04 correction)** Rollback split into a default **partial** rollback (undoes only the illumination/detail/search additions; explicitly leaves `anon`'s SELECT revoked and the counter RPC intact) and an explicitly-warned **full** rollback (also reopens the original direct-REST privacy exposure). Both tested against a local database — partial confirmed to preserve the revoke and the counter while removing the new functions/table/view/columns; full confirmed to restore the original grant as documented. See §5 below.
- [x] `npx tsc --noEmit`, `npx eslint`, `npx next build` all pass clean on every touched file; the one pre-existing, unrelated lint error (`locationsMap` could be `const`) predates this work and was left alone.
- [x] **(2026-12-04)** A full, current production database backup exists, is encrypted, and has been restore-tested (`docs/DATABASE_BACKUP_RECOVERY.md` §3.4) — data integrity and today's actual (pre-Phase-B) permission state both confirmed against a disposable local database. The daily schedule is installed and tested.
- [x] **(2026-12-04)** The database password was reset after being accidentally exposed in this process's own terminal output during backup setup (unrelated to Phase B itself). Production functionality was independently confirmed unaffected immediately after: `GET /api/listings/count` returned the correct live count (608), `GET /api/listings?state=Oregon` returned correct real data, and the homepage/map both responded normally — consistent with the app never using the Postgres password directly (it authenticates via the Supabase REST API with the anon/service-role keys, a separate credential).

---

## 3. Deployment steps

### Step A — Deploy application code (git push; your approval to push is separate from this document)
Covers: the service-role switch on `/api/listings` GET, the POST insert restructuring, `force-dynamic` + `Netlify-Vary` on `/api/listings`, the three new endpoints (`/api/map/illumination`, `/api/listings/[id]`, `/api/search`), the updated `/api/listings/count`, the `MapPageClient.tsx` flag-gated mount effect (inert — the flag defaults off), and `netlify/functions/illumination-cache-refresh.mts`.

**Before pushing, confirm in the Netlify dashboard that `NEXT_PUBLIC_ILLUMINATION_LAYER` is NOT set to `"1"` in production environment variables.** Leaving it unset (the default) means this deploy changes nothing about the live map's visible behavior — confirmed locally via `tsc`/`eslint`/`next build`, but genuinely confirming *no visible change* still requires your own look at the live site after this step, since there's no browser-automation tool available in this process to do that for you.

### Step B — Confirm the deploy is live
Check the Netlify dashboard for the published deploy, then independently load the production site and confirm the map, list view, and listing counter all still work exactly as before. This check is now valid regardless of whether the migration has run yet — the counter's fallback (§1) means it's expected to keep working correctly at this exact point, not just once Step C completes.

### Step C — Apply the database migration. **Done, 2026-12-04.**
Applied via the Supabase SQL editor. `coarse_cells = 14` at today's scale. See §7 for the permission correction made to the migration before this run, and the full live-verification record.

### Step D — Post-deploy verification. **Done, 2026-12-04 — all passed.**
- [x] `GET /api/listings?state=Washington`, `?state=California`, `?state=Oregon` return genuinely different, state-correct data and row counts (511/16/81) — confirmed.
- [x] `GET /api/listings/count` returns the correct count (608), now resolving via its primary RPC path (confirmed via a direct RPC call with the anon key) rather than the fallback.
- [x] A direct Supabase REST call (anon key, no app code involved) against `/rest/v1/listings` returns `401`/`42501` (permission denied) rather than raw rows — confirmed directly.
- [x] Map and homepage respond normally.
- [ ] List view, state/county picker, filters, and direct links were not independently re-clicked through in a browser — no browser-automation tool is available in this process; nothing about this migration touches those code paths, so this is a reasoned, not a live, confirmation.
- [ ] Listing submission and the authenticated seeder edit flow were **deliberately not exercised with a real write against production** — this migration never touches the `listings`/`listing_locations` write grants or any seeder-related object, so there's no plausible mechanism for breakage, and creating synthetic production data solely to re-confirm an unrelated, unchanged path wasn't judged worth the cleanup it would require.

---

## 4. Caching clarification (your question #4, answered and corrected)

**Short answer: `force-dynamic` does not, by itself, make Netlify's CDN vary its cache by query string — and the original "state caching" fix was therefore incomplete.** Confirmed against Netlify's own CDN-caching documentation (not assumed):

- `export const dynamic = "force-dynamic"` only stops *Next.js* from statically optimizing a route, so the handler body actually re-executes and re-reads `searchParams` on every request. It says nothing to *Netlify's* CDN edge about how to key its cache.
- By default, Netlify's CDN edge cache key **ignores the query string entirely** — this, not anything about `force-dynamic`, is the complete explanation for the original bug (`?state=Washington` and `?state=California` both served Oregon's cached response).
- The actual fix is a second, independent mechanism: an explicit `Netlify-Vary: query=state` response header, telling the edge to key its cache by the `state` parameter specifically. Both pieces are now in `/api/listings`'s GET response. The same latent bug was also found and fixed in the new `/api/map/illumination` route before it ever shipped (it has four bbox params plus a zoom band, all now listed in its own `Netlify-Vary` header).
- **Yes, reliable state-specific shared caching can be retained without added complexity** — this is exactly as simple as the original design intended, it just needed the one additional, correctly-named header. No architecture change, no new service, no extra round-trip.
- **One caveat surfaced while checking this, worth flagging rather than fixing right now:** the illumination layer's bands 1–2 take raw, per-pixel viewport floats as cache-key inputs. Two different visitors' viewports will essentially never match exactly, so — even with the `Netlify-Vary` fix above making caching *correct* — genuine cross-visitor cache *sharing* at those bands won't materialize until the bbox itself is quantized to a shared grid before it reaches this route (the architecture document's own §4.2(a) design intent, not yet implemented at the HTTP layer — `snap_to_grid` today only shapes the returned cluster centers, not the request's cache key). This doesn't block the current deployment — nothing in production calls this route yet — but it's a real gap to close before this layer is ever turned on for real traffic, since it's exactly the caching benefit Phase B's cost case depends on at those zoom levels.
- This cannot be fully verified locally either way — there's no CDN layer in dev — so Step D above includes the live check that actually confirms it.

---

## 5. Rollback procedure

**Two different rollback scripts exist on purpose, and picking the right one matters — this is the correction from 2026-12-04, not a restatement of the original.** The original single rollback script restored `anon`'s original `SELECT` grant on `listings` as part of undoing everything else, which — if run while that script's implications aren't front of mind — silently reopens the exact direct-REST privacy exposure (`steward_email`, `outreach_notes`, `bounce_info`, `manual_outreach_at` readable via a raw Supabase REST call) that foundational fix #1 exists to close. The app would look completely fine; only a direct REST probe would reveal the hole is back.

### 5.1 Default: partial rollback — use this unless you specifically need to undo foundational fix #1

`supabase/rollbacks/20261209_phase_b_illumination_layer_PARTIAL_ROLLBACK.sql` drops only the genuinely new illumination/detail/search surface — `illumination_clusters_mid`, `illumination_points_in_view`, `get_listing_detail`, `search_listings`, `refresh_illumination_coarse_cache`, `snap_to_grid`, `cell_size_for_band`, the coarse cache table, the `illumination_points` view, and the `geom` columns/indexes. It **never touches** the `listings` SELECT grant and **never touches** `get_active_listings_count()` — structurally, not just by intent, since the one statement that would reopen the exposure simply isn't in the file.

1. Run it against production.
2. The currently-deployed app code stays safe and running throughout: GET/POST on `/api/listings` use the service-role client (unaffected), and the counter keeps working via its fallback (§1). Only the three brand-new, not-yet-linked endpoints stop working until the migration is reapplied or fixed.
3. **Verified against a local database:** after applying the full migration then this partial rollback, `anon` is still correctly denied `SELECT` on `listings`, `get_active_listings_count()` still works for `anon`, and all the dropped objects are confirmed gone.

### 5.2 Full rollback — only if you intend to undo foundational fix #1 too

`supabase/rollbacks/20261209_phase_b_illumination_layer_FULL_ROLLBACK.sql` does everything the partial one does, **plus restores the original grant that includes `anon`/`authenticated` SELECT on `listings`.** Its header carries the same warning as here. Use this only when you've specifically decided to revert that far — not as a default "undo Phase B" action.

1. Run it against production, understanding that it reopens the direct-REST exposure the moment it commits.
2. If the intent is to go all the way back to the pre-Phase-B *app code* too (the version that reads `listings` with the anon client for GET), that app-code revert must happen in the same window — never leave the pre-Phase-B app code live while the migration (new grants) is still applied, and never leave the *current* app code live indefinitely with the original, permissive grant restored either, since that's the exposure sitting open with nothing enforcing field-level trimming except the application layer alone (the same single-layer-of-defense situation foundational fix #1 was built to avoid).
3. **Verified against a local database:** confirmed this script restores `anon`'s direct `SELECT` on `listings` exactly as documented — i.e., confirmed the tradeoff is real, not just asserted.

### 5.3 Scheduled refresh function

If `netlify/functions/illumination-cache-refresh.mts` ever needs to be disabled quickly, Netlify's function dashboard lets you disable a specific scheduled function without a code deploy.

---

## 6. Summary of exactly what requires you, personally

- **Done:** approving and pushing the app-code deploy (Step A).
- **Done:** confirming `NEXT_PUBLIC_ILLUMINATION_LAYER` is not set in Netlify's production environment.
- **Done:** applying the database migration (Step C) — including the permission correction in §7, pasted and run via clipboard directly from the tested file.
- **Done:** Step D's live checks that don't require a real production write; the two that were deliberately not performed with real writes are noted there, not silently skipped.
- **Done:** the one-time backup setup, the first production backup, its restore test, and the recurring schedule are all complete and verified (`docs/DATABASE_BACKUP_RECOVERY.md` §2–3). Your database password and encryption passphrase never passed through this process as values, though the DB password was briefly exposed by an unrelated terminal-output accident during setup and was reset as a precaution — production was independently confirmed unaffected.
- Still open, your call: finishing the `OFFSITE_SYNC_DIR` setup once Google Drive for Desktop is installed and signed in (`docs/DATABASE_BACKUP_RECOVERY.md` §2.4) — optional, off by default, not required for Phase B.
- Choosing between the partial and full rollback script if a rollback is ever needed (§5) — this process can explain the tradeoff but the choice of which to run is yours.
- Checking the Netlify dashboard's function logs to confirm the scheduled cache-refresh's actual 12:00pm run — this process cannot do that (a direct invocation attempt correctly returns `403`).
- The WebGL rendering wiring itself remains entirely unstarted and is not part of this deployment at all.

---

## 7. Permission correction found during pre-apply review, and the full post-migration live verification

Before the migration was ever run against production, reviewing it against the Supabase SQL Editor's own "created without Row Level Security" warning on `illumination_coarse_cache` surfaced a real, independently-confirmed gap: this Supabase project applies `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES/FUNCTIONS TO anon, authenticated, service_role` for the role that creates new objects (confirmed directly in the real production database dump examined during backup/restore testing, not assumed). Because the SQL Editor runs as `postgres`, every `CREATE TABLE`/`CREATE FUNCTION` in the migration silently carried the full privilege set to `anon`/`authenticated` the instant it ran — and `REVOKE ... FROM PUBLIC` does not undo this, since the default grant lands on the named roles directly, not through `PUBLIC`.

**Three objects, closed inside the migration's own transaction, before `COMMIT`, not after:**
- `illumination_coarse_cache` — was also carrying `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` for `anon`/`authenticated` beyond the intended `SELECT`. `REVOKE ALL ... FROM PUBLIC, anon, authenticated` before re-granting exactly `SELECT`.
- `refresh_illumination_coarse_cache()` — `anon`/`authenticated` retained direct `EXECUTE` despite the migration's existing `FROM PUBLIC` revoke. An additional `REVOKE EXECUTE ... FROM anon, authenticated` closes it; the function owner keeps implicit execute automatically regardless (Postgres doesn't let `REVOKE` strip an owner's rights on their own object).
- `illumination_points` (the view) — **found only because this was checked explicitly, not part of the original migration's own review.** Confirmed live, pre-fix: `anon` could `SELECT * FROM illumination_points` directly via Supabase's Data API, bypassing the `SECURITY DEFINER` functions meant to be its only access path. `REVOKE ALL ... FROM PUBLIC, anon, authenticated` closes it. (Write privileges were also present via the same mechanism but structurally blocked regardless, since Postgres refuses writes through a `UNION ALL` view — confirmed directly; the revoke removes the unused privilege bits anyway.)

RLS itself was correctly left disabled on `illumination_coarse_cache` — the warning's suggested fix wasn't the applicable one here; grants were the actual gate, confirmed by the fact that RLS wouldn't have changed any of this.

**Retested locally** against a disposable database configured with the exact same default-privilege rule (reproducing the production mechanism, not approximating it) before applying anything to production — all three corrections confirmed, plus a full regression of everything previously verified (privacy masking, the four illumination/detail/search functions, the counter, anon's insert path) with nothing broken.

**Live-verified in production immediately after applying**, via the public REST API with the anon key (the same key embedded in every page load — not a credential this process needed to be given):
- `anon` direct access to `listings`, `illumination_coarse_cache` writes, `illumination_points`, and `refresh_illumination_coarse_cache()` — all four correctly return Postgres error `42501` (permission denied).
- `anon` access to `illumination_coarse_cache`'s own `SELECT`, `get_active_listings_count()`, and `illumination_clusters_mid()` — all three work correctly.
- The application layer (state-specific caching, public listing fields, email-visibility masking, the counter, the three new endpoints, map, homepage) — all confirmed correct, matching §3's Step D checklist above.

**`authenticated`-role restrictions confirmed, 2026-12-04** — the same checks as above, for the other role everything was granted/revoked for. A live external probe *as* `authenticated` isn't possible from here: Supabase's Data API doesn't expose `information_schema` (confirmed by direct 404), the project's root schema endpoint requires a secret key not the anon key (confirmed by direct 401), and this app never issues real Supabase Auth JWTs to end users (seeders/stewards use custom HMAC session cookies, not Supabase Auth) — so there's no token to probe with. Two read-only checks that *were* possible instead:
- **Textual:** every `REVOKE`/`GRANT` statement in the exact migration that was applied names `anon` and `authenticated` together, with zero asymmetry anywhere in the file — confirmed by direct inspection of the applied SQL.
- **Empirical:** re-ran the full local replication (the exact migration, against a database configured with the real default-privileges rule) with `SET ROLE authenticated` in place of `anon` for every check in this section. Results were identical in every case: blocked on `listings`, `illumination_coarse_cache` writes, `illumination_points`, and the refresh function; working correctly on the counter, `get_listing_detail`, and `illumination_coarse_cache`'s own `SELECT`.

## 8. Carried over to next session

Two verification items from §3 Step D were deliberately left incomplete this session, not overlooked — both require something this process doesn't have access to:

- **Confirming the scheduled cache-refresh function's actual 12:00pm (and subsequent hourly) runs succeeded.** The refresh mechanism itself is fully verified (your manual run via the SQL Editor; this process's own `service_role`-equivalent local testing), but confirming the *scheduled* invocation specifically requires the Netlify dashboard's function logs — a direct HTTP attempt to invoke it correctly returns `403`. Check **Netlify → Cloud compute → Functions → illumination-cache-refresh → Invocations** for a clean run history.
- **Listing submission and authenticated seeder editing, exercised live.** This migration never touches the `listings`/`listing_locations` write grants or any seeder-related object, so there's no plausible mechanism by which it could have broken either — but that's a reasoned confirmation, not an observed one. If you want this independently confirmed rather than inferred, the next session can either walk through it live in a browser with you, or discuss whether a disposable, clearly-marked test listing (created and then removed the same way Phase A's own verification did) is worth the cleanup it would require.
