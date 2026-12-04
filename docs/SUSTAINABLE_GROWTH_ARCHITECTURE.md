# Canary Commons — Sustainable Growth and Geographic Data Architecture

**Status:** assessment and planning document. No application code, database schema, or infrastructure setting was changed in producing this — see [`CLAUDE.md`](../CLAUDE.md) and the request that produced this document for that constraint.
**Date:** 2026-12-08.
**Companion documents:** [`PROJECT_GUIDE.md`](./PROJECT_GUIDE.md) (architecture, functionality, status) and [`FLIGHT-READINESS.md`](./FLIGHT-READINESS.md) (live infrastructure cost/usage/safeguards) are both authoritative and actively maintained — this document builds on their measured data rather than re-deriving it, and should itself be kept current the same way once any of its recommendations are acted on.
**Method:** produced by (1) reading both companion documents in full, (2) a read-only, file:line-cited trace of the actual current map/listings/data-loading code, and (3) external research into current provider pricing and comparable architectures. Every factual claim below is labeled **MEASURED** (a number taken directly from production or documented pricing), **CODE-CONFIRMED** (verified by reading the exact current source), or **MODELED/ESTIMATED** (a projection built from stated assumptions) — never asserted without that label. Where something could not be verified, that is stated explicitly rather than guessed.
**Revision note (2026-12-08, same day):** reviewed by Ren together with ChatGPT and revised in place in response to specific technical feedback — cache-key and compute-cost precision in the geographic mechanism (§4.2), explicit preservation of search/list/filter/direct-link functionality (§4.3), a scoped privacy recommendation (§3.1), a more precise financial model including an honest crossover analysis (§5), a lights-counter caching fix (§3.2), and a corrected first-open decision — a configurable default region, not an immediate national default (§4.5). The document was restructured (new §3, renumbered §4–§7) to give the immediate, independent fixes a clearly separate home from the larger geographic architecture change, per explicit request.
**Second revision note (2026-12-08, same day):** Phase A (§3 — privacy cleanup and lights-counter caching) has now been **implemented and locally verified** — see Phase A's status in §6 for the full detail. Not yet deployed; awaiting approval. §4.3 was also corrected to explicitly state that the existing state-scoped endpoint must stop auto-firing on map entry/mount — it should fire only on an explicit user action (picker selection, list-view open, direct link, search) going forward, never merely because the structured-navigation controls still exist. Phase B itself remains entirely unbuilt.

**Third revision note (2026-12-09):** Phase A was deployed and its two foundational findings (direct-REST exposure of the restricted fields bypassing the API-layer fix entirely; CDN caching not varying by the `state` query parameter) were incorporated into Phase B as prerequisite foundational fixes, per Ren's explicit instruction, and both are implemented and locally verified alongside the rest of Phase B. Phase B's database/API layer (PostGIS, spatial indexing, the precomputed coarse cache, the three new endpoints, the client-side feature flag gating the one passive full-state-fetch call site) is now **implemented and locally verified** — see Phase B's status in §6. Wiring the new data into `MapClient.tsx`'s actual WebGL rendering, and all genuinely visual/browser-level verification, remain explicitly outstanding — not deployed, not attempted blind without a way to see the result. No production migration has been applied.

**Fourth revision note (2026-12-04): Phase B's app code and database migration are now both deployed to production.** App code shipped first (per the deployment-order rule in `docs/PHASE_B_DEPLOYMENT_CHECKLIST.md` §1) and was live-verified before the migration ran. A real permission gap was found during pre-apply review — not after — and corrected inside the migration's own transaction before it was ever run against production: this Supabase project auto-grants broad default privileges to `anon`/`authenticated` on every new table/view/function the SQL Editor creates, independent of anything the migration states explicitly, which left `illumination_coarse_cache`, `illumination_points`, and `refresh_illumination_coarse_cache()` more open than intended. Closed, retested locally against a database configured with that exact default-privilege rule, then verified live in production immediately after applying — every check passed (see §6 Phase B for the full record). The feature flag remains off; WebGL rendering wiring and browser-level verification remain the explicitly outstanding piece, not yet started.

---

## 1. Executive summary

**The guiding principle — Canary should become more luminous without becoming proportionately more resource-intensive — is not yet true of the current architecture, but the gap is smaller and more tractable than it might sound.**

The current map works by downloading every active listing in a selected state, every time, and drawing each one as an individual point. That is a genuinely reasonable design at 608 listings concentrated in three states. It stops being reasonable, mechanically and provably, as listing count grows — not because anything is broken, but because the *amount of data shipped per visit scales linearly with the number of listings in view*, and today "in view" means "in the whole state," not "in the viewport." Supabase egress and Netlify bandwidth both ride on the same bytes, so this is a cost problem on two metered dimensions at once, not just one.

**The good news, confirmed by direct code tracing:** several of the things that would be hardest to fix are already done well. There is no unnecessary polling, no redundant full-table rebuilds, no stale-geocoding waste (fixed Dec 1), no DOM-marker performance cliff (the map already renders via efficient WebGL circle layers, not individual marker elements), and a returning visitor's last-explored region is already remembered device-locally. The shared 30-second CDN cache on `/api/listings` is doing genuine cross-visitor work, not just looking like it. The problem is narrower than "rearchitect everything" — it is specifically: **the data-fetch has no concept of viewport or zoom, and neither does the rendering layer.** Fixing that one axis is the core of this document.

**Two small, independent fixes are worth doing immediately, regardless of any decision on the larger work (§3):** a narrowly-scoped privacy cleanup of several public-but-operational listing fields, and a one-line caching fix for the visitor-count endpoint. Neither depends on, or blocks, the geographic architecture change.

**The recommended fix for the larger problem does not require new infrastructure.** PostGIS — already a standard, togglable Supabase extension — can compute cheap, zoom-appropriate cluster aggregates (centroids + counts) server-side, in one new endpoint, returning a payload whose size is bounded by *what's visible on screen*, not by how many listings exist underneath. The existing glow/halo/core rendering technique — the actual visual language that makes Canary feel luminous — does not need to change at all; it just needs to be fed this new, bounded data source instead of the full flat array at low zoom. Getting the mechanism right requires more precision than "just cluster the points," though: §4.2 now treats cache-key stability, spatial indexing, response-size bounding, and — critically — the distinction between a bounded *response* and bounded *database work* as first-class design requirements, not afterthoughts. §4.3 is equally important and new: it explains specifically how search, list view, filters, mobile behavior, and direct links keep working once the map stops holding one giant flat array, rather than assuming the visual controls staying the same means the data layer underneath can too.

**Honestly: at today's listing count, the new architecture's byte savings are real but not dramatic, and the case for building it now rests more on the shape of the growth curve than an immediate windfall.** §5.2 works through this crossover explicitly with stated assumptions, including a sensitivity check against a pessimistic scenario, rather than asserting a win at every scale.

**Vector tiles, "Near Me," dedicated connection pooling, and any CDN-layering in front of Netlify are all explicitly deferred** — not merely lower-priority, but decided against for this phase (§4.5, §6, §7). They solve problems Canary doesn't have yet, each at a cost (a batch-regeneration pipeline, added complexity, or — for a Netlify-fronting CDN specifically — a documented anti-pattern Netlify itself advises against) that isn't justified until the measurable thresholds in §6 are actually crossed.

**The first-open experience decision is narrower than originally proposed.** A national default is not authorized. Instead, the default region becomes *configurable* — Oregon today, able to move to the Pacific Northwest and eventually national as real coverage grows — communicating abundance within whatever region is currently configured, with state selection preceding county selection, and the already-working remembered-region and direct-link behavior unchanged (§4.5).

**Financially, the sharper near-term risk is still not listing-count growth — it's an unmanaged traffic surge against Netlify's credit model**, which pauses the entire site rather than overbilling when auto-recharge is off. That risk is unchanged by anything in this document and is tracked in `FLIGHT-READINESS.md` §6/§7. One correction this revision makes explicitly: **neither "auto-recharge on" nor "Supabase's spend cap is on by default" should be read as a verified maximum-exposure guarantee** — both describe a mechanism, not a confirmed dollar ceiling (§5.3, §5.5).

---

## 2. Current architecture and measured resource consumption

This section states what the code and the two companion documents actually show today — not what seems likely. Citations are file:line where code was read directly this pass. Unchanged from the prior edition of this document except where noted.

### 2.1 The visitor journey, traced

| Step | What happens | Network calls | Label |
|---|---|---|---|
| Open `/` (homepage) | A canvas/CSS starfield animation ("Follow the Canary"). **Zero listing data loads.** | None | CODE-CONFIRMED (`app/page.tsx`, `app/components/CanaryFormationHero.tsx`) |
| Open `/map` | Three independent, uncoordinated fetches fire on mount: the active state's listings, `/api/affiliates`, and — only if a county is already selected via URL/remembered region — `/api/stories?state=&county=`. | 2–3 requests, not batched | CODE-CONFIRMED (`MapPageClient.tsx:335`, `:666`) |
| `/api/listings?state=X` resolves | Returns **22 columns** per listing (`PUBLIC_LISTING_FIELDS`, `app/api/listings/route.ts:102-104`) for every active listing in that one state, plus an **unconditional, unscoped full-table fetch of `listing_locations`** joined client-side regardless of the state requested. Filtered to `status = 'active'` only. | 1 request | CODE-CONFIRMED (`route.ts:101-178`) |
| Pan, zoom | Mapbox reverse-geocodes the settled position (not a Supabase call) — this redundant-call problem was already found and fixed Nov 26, 2026 (commit `539b28a`); it is Mapbox cost, not data cost, and not re-litigated here. | 0 Supabase calls | CODE-CONFIRMED / per `FLIGHT-READINESS.md` §2 |
| Select a state/county, click a marker, type a search term | All filter the **already-loaded, in-memory array** client-side. Zero new requests. | 0 | CODE-CONFIRMED (`MapPageClient.tsx:473-584`) |
| Select a *different* county (with stories already loaded) | Fires a real `GET /api/stories?state=&county=` round-trip — the one interaction that is **not** purely client-side filtering. | 1 request | CODE-CONFIRMED (`MapPageClient.tsx:653-667`) |
| Open a listing | Reads from the already-loaded array — the full 22-column record was already downloaded at state-load time, so "opening" a listing is free, but the payload cost was paid earlier whether or not anyone opens that listing. | 0 (cost already paid) | CODE-CONFIRMED |
| Live visitor counter | Polls `GET /api/listings/count` every 60 seconds, **pauses while the browser tab is hidden**, and uses a `select(count, head:true)` query that transfers zero rows — just a header. Currently `Cache-Control: no-store`, by original design, so the number is never stale — **revisited in §3.2 below**, since a modest delay is explicitly acceptable and the current setting means every open tab independently hits Supabase every 60 seconds with no sharing at all. | 1 tiny request/60s/open tab, zero shared caching today | CODE-CONFIRMED (`useLightsCount.ts`, `app/api/listings/count/route.ts:29`) |
| Close tab, return later (same device, same session) | If the browser tab/session is gone, this repeats the full state-load cost. Within the *same* tab session, a state already loaded is never re-fetched (`loadedStatesRef`), but that cache lives only in React state — nothing persists it across a reload. | Same as first open, or 0 if same tab/session | CODE-CONFIRMED |

### 2.2 What's already good — confirmed, not assumed

- **No unnecessary background computation.** A full repo-wide trace found exactly two recurring background requests: the 60-second visitor-count poll (pauses when the tab is hidden) and a 1-second-debounced, fire-and-forget search-log write. Nothing else polls, prefetches, or re-fetches on an interval. **CODE-CONFIRMED.**
- **No redundant geocoding.** Both the client-side reverse-geocode storm (fixed Nov 26) and the unconditional re-geocode-on-every-save bug (fixed Dec 1) are already resolved and were independently re-confirmed in the Dec 5–8 documentation passes. **CODE-CONFIRMED.**
- **A real, working shared cache already exists.** `/api/listings` and `/api/affiliates` both send `Cache-Control: public, s-maxage=30, stale-while-revalidate=60`. This is not cosmetic — Netlify's own documentation confirms this header achieves genuine CDN-edge, cross-visitor caching on Netlify specifically (not just origin-level request coalescing), so Supabase is re-queried at most once per ~30 seconds of sustained traffic, regardless of how many visitors arrive in that window. **CODE-CONFIRMED** (header text) **+ verified against Netlify's documented caching behavior.**
- **Rendering is already efficient at the technique level.** The map draws listings as six WebGL circle layers (outer glow, halo, core dot, and selected-state variants of each, plus an invisible hit-area layer) over one GeoJSON source — not individual DOM marker elements, which would degrade far sooner. This is also, not incidentally, the actual visual mechanism that makes Canary feel luminous. **CODE-CONFIRMED** (`MapClient.tsx:558-680`).
- **A returning visitor's last-explored region is already remembered, device-locally** (`canary_last_region`, via `useLastRegion.ts`), and an explicit "Home" affordance exists separately (`canary_home`). Neither is sent to any server or shared across visitors. **CODE-CONFIRMED.**
- **Conditional geocoding, rate limits, and the submission cap are all live and correct** — see `PROJECT_GUIDE.md` §3/§4 and `FLIGHT-READINESS.md` §4, re-confirmed as part of this pass's reading, not re-derived.

### 2.3 What actually drives cost today, and where the real gap is

Two things, and only two things, don't yet scale the way the guiding principle asks for:

1. **The data fetch has no concept of viewport or zoom — only "state."** `/api/listings` accepts exactly one scoping parameter (`?state=`). Someone looking at a single county, or zoomed out to see the whole country, makes the same request shape: "give me everything active in this state," full stop. At 608 listings concentrated in three states, this is invisible. The cost scales **linearly with listings-per-state** and, because every visitor pays it independently (modulo the 30-second shared cache), **the total bandwidth bill scales with listings × visits — multiplicatively, not additively.** This is the single mechanical fact §4 exists to change.
2. **The rendering layer has no zoom-dependent aggregation either.** Every listing currently held in memory is drawn as its own circle feature at every zoom level, with no clustering or simplification at low zoom. This doesn't cost bandwidth (the data's already loaded), but it is the first thing that will visibly degrade — GPU feature count, search/filter performance over the flat array — as listing count grows by orders of magnitude, independent of the bandwidth question. **CODE-CONFIRMED**, not yet a measured problem at today's scale.

One real nuance worth naming plainly: because a state, once loaded into a tab's in-memory cache, is never re-fetched for the rest of that session, **a tab that loaded a region ten minutes ago will keep showing that data until the page reloads** — independent of the 30-second server-side cache, which only bounds how stale a *new* fetch can be, not how long an existing tab holds onto what it already has. This matters for §4.6 (moderation/edit visibility) but is a reasonable, low-stakes trade-off today, not a bug.

`listing_locations` (multi-location rows) is fetched as a full, unscoped table on every call, regardless of state. At today's ~27 rows this is free. It will not stay free indefinitely, but it scales with *total multi-location rows*, not visitor count, and is a much smaller, later concern than the primary listings payload — named here for completeness, not urgency.

---

## 3. Immediate, independent fixes

Both items below are small, narrowly scoped, and can be implemented on their own timeline, independent of any decision about §4's larger geographic architecture work. Neither requires a schema change, a new service, or new infrastructure.

### 3.1 Privacy cleanup — public listing fields

**Status: implemented and locally verified 2026-12-08 — see §6, Phase A, for the exact change and test results. Not yet deployed.**

`PUBLIC_LISTING_FIELDS` (`app/api/listings/route.ts:102-104`) currently ships 22 columns, unconditionally, in every public `/api/listings` response. Four of them were flagged for review:

| Field | What it is | Legitimate public use? | Recommendation |
|---|---|---|---|
| `outreach_notes` | Internal notes from seeder outreach activity | None found | **Remove from every public response.** Already available to admin/seeder surfaces via their own service-role-backed path — no functionality is lost. |
| `bounce_info` | Email-bounce tracking for outreach | None found | **Remove from every public response.** Same as above. |
| `manual_outreach_at` | Timestamp of a manually-logged outreach touch | None found | **Remove from every public response.** Same as above. |
| `steward_email` (alongside `no_public_email`) | The listing's steward contact email, with a flag apparently meant to control whether it's shown publicly | Legitimate *in principle* — some stewards may want a public contact path | **The server should enforce `no_public_email` itself, not just ship both fields and trust the frontend to render conditionally.** See below — this is CODE-CONFIRMED to currently not be enforced server-side. |

**The `steward_email` finding is the more important one and deserves to be stated precisely.** `steward_email` and `no_public_email` are both present, unconditionally, in the same public field list — CODE-CONFIRMED. That means whatever `no_public_email` is meant to suppress is, at best, a *client-side rendering choice*, not a server-side privacy boundary: the raw email address is already present in the JSON response regardless of the flag's value, readable by anyone who opens the network tab, independent of what the UI chooses to display. (Whether the current frontend does, in fact, conditionally render based on this flag was not re-verified this pass — but even confirming that wouldn't change the finding, since the server already sent the value either way.) The fix is small: when `no_public_email` is true, omit `steward_email` from the response entirely, server-side — not merely hide it in the UI.

**This must not be solved by moving these fields into the new on-demand detail endpoint proposed in §4.2 instead of the list/map response.** That endpoint is still public and unauthenticated — anyone who knows or guesses a listing id could read them there just as easily. The only correct fix is excluding them from every response an unauthenticated caller can reach, full stop. The admin and seeder-facing surfaces that legitimately need these fields already use the service-role client, a separate, already-authenticated path unaffected by this change.

**Scope of the fix:** a trimmed `PUBLIC_LISTING_FIELDS` list (three fields removed outright) plus one conditional (omit `steward_email` when `no_public_email` is true) in `app/api/listings/route.ts`. No schema change, no dependency on §4, implementable and shippable entirely on its own.

### 3.2 Lights-counter shared caching

**Status: implemented and locally verified 2026-12-08 — see §6, Phase A. Not yet deployed.**

`GET /api/listings/count` currently sends `Cache-Control: no-store`, by deliberate original design, so the number is never stale. That design goal does not require zero caching to hold in practice — a modest delay is explicitly acceptable, and the count changes slowly relative to how often any individual browser tab polls it (every 60 seconds, per §2.1).

**Recommendation:** change the header to the same shared-cache pattern already proven on `/api/listings` (§2.2) — e.g., `public, s-maxage=30, stale-while-revalidate=60`. Many tabs polling within the same short window then share one origin read instead of each independently hitting Supabase every 60 seconds. This requires no new service, no background process, and no schema change — a one-line header change on an existing endpoint, which is exactly the kind of fix explicitly asked for here.

---

## 4. Proposed sustainable architecture

### 4.1 The core idea: illumination and information as genuinely separate layers

The current architecture conflates two different things that the guiding principle asks to be separated:

- **Illumination** — "something is here." A visual signal of participation: a glow, a point, a density. This is what should be visible at any zoom, to anyone, cheaply, regardless of how much underlying data exists.
- **Information** — "here is what it is." The actual listing: name, description, website, category, contact path. This should load when someone intends to use it — selecting a light, searching, opening a local list — not as a side effect of merely looking at the map.

Today, every fetch delivers full information for an entire state, and the illumination a visitor sees is just that information rendered as dots. There is no independent, lighter-weight illumination layer. Building one, carefully, is what the rest of this section works through.

### 4.2 The mechanism

**One new, read-only endpoint**, parameterized by viewport and zoom, returning either cluster aggregates (low zoom) or individual lightweight points (high zoom). Getting this right requires more than "query by bounding box" — the following design decisions respond directly to specific technical concerns raised in review, and are now treated as requirements, not refinements to add later.

**a) Cache keys must be tile-aligned, not raw viewport bounds.** Two visitors looking at "roughly the same area at roughly the same zoom" must produce the *same* cache key, or the cache barely helps at the exact moment it matters most (high concurrent traffic). The fix: define a small number of discrete **zoom bands** (e.g., national/multi-region, regional/multi-state, state/multi-county, county/city), and within each band, snap the requested viewport to a **fixed grid of cells** at a resolution appropriate to that band — the same conceptual approach as the XYZ tile scheme web maps already use, just applied to a query parameter rather than a literal map tile. The endpoint's cache key becomes `(zoom band, set of cell ids covering the viewport, active filters)`, not raw min/max latitude and longitude. This is what makes "many visitors looking at the same region" collapse into one shared cache entry instead of each minting a unique one.

**b) Spatial indexing is required, not optional.** A GiST index on the geographic column (`ST_SetSRID(ST_MakePoint(lng, lat), 4326)` or equivalent) ensures every cell-bounded query — aggregate or individual-point — is an index scan over the relevant area, not a sequential scan of the whole table.

**c) Response size must be bounded by an explicit cap with a defined fallback, not an assumption about zoom.** "High zoom means few points" is usually true but not guaranteed — a dense urban core could exceed a reasonable individual-point cap even at a moderate zoom. The server enforces a hard row-count ceiling (e.g., 200–300 points); if a request's cell(s) would exceed it, the server returns the clustered/aggregated shape for that specific area instead of overflowing, regardless of which zoom band the client thought it was in. This is the actual bounding mechanism — the zoom-band split in the original design was a reasonable default, not a guarantee, and this closes that gap.

**d) Query limits and request cancellation on the client.** An in-flight request is cancelled (`AbortController`) if the camera moves again before it resolves, so rapid panning doesn't pile up stale requests whose results get discarded anyway. Server-side, the same hard `LIMIT` backing (c) applies regardless of what the client requests.

**e) Fetch only once the camera settles.** The same debounce-on-`moveend`/idle pattern already used for the existing Mapbox reverse-geocode trigger (CODE-CONFIRMED to exist today for that purpose) applies to the new endpoint too — a short settle window, not a fetch on every intermediate frame of a pan or zoom gesture.

**f) Cluster positions must be stable across pan and zoom — this is why grid-snap, not live k-means/DBSCAN, is the right starting point, not just the cheapest one.** Because cells are pinned to a fixed grid per zoom band, the *same* underlying cell always aggregates to the same centroid and count regardless of exactly which viewport window a given request happened to cover. A live per-request k-means or DBSCAN recomputes cluster boundaries from whatever's exactly in view, which causes clusters to visibly jump, merge, or split as someone pans even slightly — a real, known problem with ad hoc clustering, not a hypothetical one. This revises the original recommendation: grid-snap should be adopted for its *stability* property, not merely as a cheap placeholder to "upgrade" from later. If a more visually refined clustering algorithm is wanted eventually, it would need to be anchored to stable cell identities to avoid reintroducing this problem — a real design cost, not a drop-in swap.

**g) Multi-location listings must be counted once per real location, consistently, in both the cluster and individual-point responses — never double- or under-counted.** The fix is structural: define a single canonical "illuminated points" source — one row per real geographic point of presence, meaning a listing's primary location plus every linked `listing_locations` row, unioned once — and have *both* the aggregate query and the individual-point query read from that same canonical source. A listing with three locations then contributes exactly three points to the illumination layer, consistently, everywhere; the listing *record* a popup resolves to remains one row regardless.

**h) No misleading omissions — a cell with at least one real listing must never render as fully unlit.** The aggregate query must not apply a "hide below N" filter; any cell with genuine participation gets a real, if minimal, light (a floor opacity/size), consistent with inviting participation in sparse regions rather than visually erasing it.

**i) A bounded response size does not mean bounded database work — this needs its own fix, specifically at the coarsest zoom bands.** A live `GROUP BY`-based aggregation, even one producing only a few hundred output rows, still does work proportional to *every active listing* on each cache miss, if it scans the full table. At today's scale this is irrelevant; at a much larger scale, under sustained traffic at the national/widest-regional zoom band specifically, repeated full-table aggregation on every cache miss becomes a real, continuous compute cost distinct from the bandwidth cost already modeled in §5 — worth naming even though it can't be measured against data that doesn't exist yet. **The fix: for the one or two coarsest zoom bands only, back the response with a small, periodically-refreshed precomputed aggregate** (a materialized view or a small summary table, refreshed on a cheap interval — minutes, not seconds — using existing scheduled-function infrastructure, not a new service) rather than a live query. Every request at that zoom band then reads a small precomputed table regardless of cache hit or miss. Higher zoom bands don't need this: their bounding box is naturally small, so an indexed live query only ever scans the listings actually inside that geography, which stays bounded by area, not by total table size.

**Full listing detail** — the fields excluded from the map/list payload after §3.1's cleanup — is fetched by a new, tiny `GET /api/listings/[id]` only when a visitor actually selects a point, matching "detailed information should be retrieved primarily when people intend to use it."

**The existing rendering technique does not change.** The same six-layer glow/halo/core GeoJSON-source approach (§2.2) gets fed cluster-point data at low zoom and individual-point data at high zoom, instead of always getting the full flat array. Only what populates it changes, and only as a function of zoom.

### 4.3 Preserving existing functionality

The illumination layer (§4.2) is **additive** — it does not replace, remove, or deprecate the existing `/api/listings?state=` endpoint. But "the endpoint stays" and "when it fires stays the same" are two different claims, and only the first one is intended. **Today, that endpoint auto-fires on `/map` mount whenever any region is known — a remembered region, a configured default, or a URL param — independent of whether the visitor asked for a list, searched, or clicked the state/county picker at all (§2.1's trace).** That auto-fire-on-mount behavior is explicitly **not** preserved going forward. Under the proposed architecture, the *only* thing that auto-loads on map entry and during passive panning is the illumination layer (§4.2) — bounded, zoom-appropriate, cheap regardless of listing count. The full state/county dataset loads **only when something the visitor actually does implies they want it**:

- Explicitly opening list view for the current area.
- Explicitly selecting a state and/or county from the structured picker.
- Following a direct link to a specific geographic area (the link itself is the intentional act).
- (If search ever needs to fall back to it for a broad query — see below — triggered by the search action itself, not by merely having a region loaded.)

Panning, zooming, simply having the map mounted, or having a remembered/configured default region present are explicitly **not**, on their own, triggers for the full-detail fetch — those are exactly the "merely by the presence of those controls" cases this revision is correcting. With that rule stated once, here is how each existing feature is preserved under it:

- **List view, including mobile.** Backed by the existing state/county-scoped endpoint — but now fetched only at the moment list view is actually opened for a given area, not pre-loaded because the map happened to mount with that area already in context. A list of real listings for a chosen region is an "information" need, and the current endpoint already returns an appropriately-sized result for it; what changes is *when* that request fires, not its shape.
- **Search.** Today, search filters the already-loaded in-memory array for whatever county/state is currently loaded — which no longer exists by default once map entry stops auto-loading it. **Recommendation: one small, new, dedicated search endpoint** (e.g., `GET /api/search?q=`), querying Postgres directly, reusing the existing synonym-expansion logic, returning a small set of matching listings regardless of the current viewport, zoom, or whether a full state has ever been loaded this session. Triggered by the act of searching itself — a clearly intentional action — not by map entry. This is a focused, independent addition, not dependent on the clustering mechanism in §4.2.
- **Practice/category filters.** For the structured state/county + list-view path, filtering still happens client-side over whatever was fetched for *that* intentional request — unchanged in mechanism, just no longer riding on data that was auto-loaded for a different reason. For the free-pan illumination layer specifically, a selected filter is passed as a query parameter into the new endpoint so the server filters before aggregating (§4.2(a)'s cache-key note still applies).
- **State → county navigation.** Selecting a state or county is itself the intentional trigger — the existing endpoint fires *because of that selection*, not because it was already primed by map mount. Still the right path for structured browsing, still populates the list view the same way it does today, just correctly gated now.
- **Direct links to a specific listing.** Resolve via the new on-demand detail endpoint (§4.2) directly — a single small record, never the full state, regardless of whether the illumination layer has loaded anything.
- **Direct links to a geographic area.** The link itself is the intentional act; it triggers the existing state/county-scoped endpoint for that one area, not an ambient preload.
- **Mobile list behavior.** Inherits the "list view" answer above — gated the same way, for the same reason.

No existing endpoint is removed or deprecated by this proposal, and no existing feature's *data shape* changes. What changes, deliberately, is the trigger: automatic-on-mount becomes intentional-on-use for every path that returns full listing detail, while the illumination layer takes over the "what loads automatically" role with a payload that stays cheap regardless of scope.

### 4.4 Data-flow diagram

```mermaid
flowchart TD
    V["Visitor opens /map"] --> MODE{"How are they navigating?"}

    MODE -->|"Free pan / zoom\n(illumination layer)"| Z{"Zoom band"}
    Z -->|"Coarsest band\n(regional / national)"| PRE["Small precomputed\naggregate table,\nrefreshed periodically"]
    Z -->|"Mid zoom"| AGG["New endpoint:\ntile-aligned cell + zoom band\nlive indexed cluster query"]
    Z -->|"High zoom,\nbounded point count"| PTS["New endpoint:\ntile-aligned cell + zoom band\nindividual points only\n(id, lat/lng, title, category)"]

    PRE --> CDN["Shared CDN cache,\ntile-aligned cache keys,\nlonger TTL at coarse zoom"]
    AGG --> CDN
    PTS --> CDN
    CDN --> MAP["MapClient: existing\nglow / halo / core\nWebGL circle layers"]

    MODE -->|"State / county picker,\nlist view, search,\ndirect link to an area"| STRUCT["Existing /api/listings endpoint\n(state-scoped) -- unchanged"]
    STRUCT --> LIST["List view + filters\n(client-side, as today)"]
    STRUCT --> MAP

    MAP --> SELECT{"Visitor selects a light,\nsearches, or opens a listing"}
    SELECT -->|"Select / direct link"| DETAIL["New detail endpoint,\ntrimmed public fields only\n-- see Section 3.1"]
    SELECT -->|"Search"| SEARCH["New search endpoint,\nsmall and dedicated"]
    DETAIL --> PG["Postgres + PostGIS,\nGiST-indexed"]
    SEARCH --> PG
    AGG --> PG
    PTS --> PG
    STRUCT --> PG
```

### 4.5 Geographic navigation and first-open experience

**A national default is not authorized at this time.** Instead:

- **The default geographic view becomes configurable** — a single named region or bounding box set in one place (a config value or small settings row, not hardcoded into the map component) — able to move from Oregon today, to the Pacific Northwest, and eventually to national, as real coverage actually grows. Each step is a configuration change, not a new architecture change, because the underlying mechanism (§4.2) is already general with respect to the area it's asked to cover.
- **Within whatever region is currently configured as default, the opening view should communicate the abundance of participation already present** — using the same §4.2 illumination mechanism, scoped to the configured region, at a zoom level that shows its lights as a fuller picture rather than a tight, cropped single-state crop. This achieves "feels abundant" at whatever scale is currently appropriate without requiring the national-scale case to be enabled first.
- **State selection must precede county selection** in the structured picker. This was not independently re-verified against the current UI's control ordering this pass (the original trace this document is built on focused on data-fetching mechanics, not picker ordering) — recommend explicitly confirming and, if needed, enforcing this ordering as part of this work, rather than assuming it already holds.
- **The device-local "last region" memory already built (§2.2) continues to work unchanged** — a returning visitor on the same device still opens where they left off, regardless of what the configured default currently is.
- **Direct links to a specific listing or geographic area are unaffected**, per §4.3.
- **"Near Me" and vector tiles are both explicitly deferred as a decision for this phase**, not merely deprioritized — restated in §6/§7 as decided, not just recommended.
- This still evolves without repeated future architecture changes: widening the configured default region later is a configuration change, and the zoom/viewport mechanism underneath doesn't need to know whether it's serving a single state or the whole country.

### 4.6 Keeping it current without full regeneration

- **No rebuild of anything is required when a listing is added, edited, removed, or moderated**, for the majority of zoom bands. The proposed endpoint queries live, indexed Postgres on every request for all but the one or two coarsest zoom bands (§4.2(i)) — not a precomputed/batch artifact in the general case. This is the specific advantage of the PostGIS approach over vector tiles (§4.7): it stays as "live" as today's architecture already is, everywhere except the deliberately precomputed coarse-zoom case, where a short refresh interval (minutes) is an acceptable, explicit trade-off for avoiding full-table work on every cache miss.
- **The existing 30-second shared CDN cache pattern extends directly to the new endpoint**, now with tile-aligned cache keys (§4.2(a)) and a **longer** cache window (minutes) specifically for the precomputed coarse-zoom responses, since those change slowly and are requested in an essentially identical shape by many visitors; higher-zoom, more locally-specific requests keep a shorter window (the existing 30s, or less).
- **Newly placed listings appearing promptly for their own contributor** is already effectively true today in practice — placement flows redirect to the seeder's own dashboard, not back into an already-mounted map tab — and remains true under the new model with no additional work.
- **Moderation changes (hide/restore/dismiss) reflecting on the public map within the existing ~30-second window (or the longer, deliberate window at coarse zoom) is the right level of consistency**, not a gap to close further — this is explicitly a case where a short delay is acceptable, not one where immediate consistency matters. The in-memory-tab-staleness nuance named in §2.3 applies equally here and is likewise an acceptable trade-off, not a new risk introduced by this proposal.
- **No new scheduled jobs, polling, or background computation are introduced**, beyond the one small, cheap, periodic refresh of the coarse-zoom precomputed aggregate (§4.2(i)) — which reuses existing scheduled-function infrastructure rather than adding a new service.

### 4.7 Options considered, and why this one

| Approach | Verdict | Why |
|---|---|---|
| **Lightweight geographic datasets** (e.g., a periodically-exported simplified point set) | Not recommended as the primary mechanism | Duplicates what a live, indexed query already does for all but the coarsest zoom bands, adds a sync/freshness problem for no benefit — and where a precomputed artifact genuinely helps (the coarsest bands), §4.2(i)'s small periodic aggregate already covers it without a separate dataset-export pipeline. |
| **Mapbox GL JS native clustering (`cluster: true`)** | Not sufficient alone | Confirmed directly against Mapbox's own documentation: **this still downloads the entire GeoJSON dataset to the browser up front** — clustering is a client-side rendering optimization only (via the bundled Supercluster library), with a practical ceiling around 50,000 points before performance degrades, and no cache-key or stability story at all. It does not touch the bandwidth problem in scope, and would reintroduce the cluster-flicker problem §4.2(f) specifically avoids. |
| **Viewport-based retrieval + server-side aggregation (recommended)** | **Recommended now** | Matches the guiding principle directly: payload size bounded by what's on screen, computation bounded by indexing (or, at the coarsest bands, precomputation). Uses infrastructure already available (Supabase/PostGIS), no new vendor, stays live everywhere except the one deliberately precomputed case. Confirmed as the pattern used by comparable large-scale map products (Zillow/Redfin-style real estate maps: country/state zoom shows server-computed cluster counts only; city zoom shows capped pins; neighborhood zoom shows individual, paginated points) — established, not speculative. |
| **Cached geographic snapshots** | Adopted as part of the core mechanism, not a separate option | §4.2(i)'s precomputed coarse-zoom aggregate *is* this idea, applied specifically where it matters most — not a general replacement for live queries elsewhere. |
| **Vector tiles (Mapbox Tiling Service)** | **Deferred — not a near-term option** | Real, well-priced (200,000 free tile requests/month, then $0.25→$0.15/1,000; 750 free tileset-hosting-days), but the generation mechanism is **batch upload, not a live feed from Postgres** — adopting it means building and maintaining a periodic regeneration-and-reupload job that does not exist today, for a scale this project is not at. Revisit once the thresholds in §6 are actually crossed. |
| **Shared CDN caching** | **Already in use; extended, not replaced** | Confirmed to work as genuine shared/edge caching on Netlify specifically. Now extended with tile-aligned cache keys (§4.2(a)) so it actually achieves cross-visitor reuse at scale, not just in principle. |
| **On-demand listing details** | **Recommended, and partially separable from everything else** | Splitting "what renders a point" from "what a listing actually contains" is valuable even before the zoom/viewport work lands, and is also the mechanism §3.1's privacy fix depends on. |

---

## 5. Comparative cost and scalability projections

### 5.1 Verified pricing and limits, consolidated

Everything with a specific number below not already in `FLIGHT-READINESS.md` was researched as part of producing the original edition of this document; everything already there is carried forward, not re-derived.

| Service | Free tier | Paid tiers / overage | Scales with | Verified? |
|---|---|---|---|---|
| **Mapbox — web map loads** | 50,000/mo | $5.00 → $2.50 per 1,000, tiered to 5M | Traffic (map opens) | **MEASURED** (documented pricing, `FLIGHT-READINESS.md` §1) |
| **Mapbox — Temporary Geocoding** | 100,000/mo | $0.75 → $0.45 per 1,000 | Traffic × pan/zoom behavior | **MEASURED** |
| **Mapbox — Permanent Geocoding** | **None** | **Block-billed**: $5 flat per 1,000-request block per cycle | Listing submissions/edits (seeding pace), **not traffic** | **MEASURED**, confirmed directly with Mapbox Support |
| **Mapbox — Vector tiles (MTS)** | 200,000 tile requests/mo; 10GB input + 20 compute units/mo tileset processing; 750 tileset-hosting-days | $0.25 → $0.15 per 1,000 tile requests above free; $0.0137/tileset-hosting-day above free | Traffic × zoom/pan (only if adopted — deferred, §4.7/§6) | **MODELED from current Mapbox pricing documentation**; not yet relevant to this project |
| **Netlify** | Personal plan (this project): $9/mo, 1,000 credits/mo, **auto-recharge disabled** | Bandwidth 20 credits/GB, compute 10/GB-hr, requests 2/10k, deploys 15 each | Bandwidth (every delivered byte, cache hit or miss — §5.2), compute (cache **misses** only — the function doesn't run on an edge cache hit), requests (cheap, roughly negligible) | **MEASURED** (account billing, `FLIGHT-READINESS.md` §1) |
| **Supabase** | Free: 500MB DB, 5GB egress + 5GB cached egress, 50k MAU, 60 pooled connections | Pro $25/mo: 8GB DB (+$0.125/GB), 250GB egress (+$0.09/GB) + 250GB cached egress (+$0.03/GB), 100k MAU (+$0.00325/MAU), 200 pooled connections, $10/mo compute credit, **spend cap on by default — but the configured dollar ceiling itself has not been verified; "on" describes a mechanism, not a confirmed maximum.** Team $599/mo: 500+ pooled connections | Database size; **origin egress specifically scales with cache misses, not total requests** (§5.2) | **Plan tier and spend-cap setting/value for this project remain UNVERIFIED from code** — pooled-connection figures and Pro pricing are documented-pricing **MEASURED**, not confirmed against this project's actual account |
| **Supabase Realtime** (not currently used) | 2M messages/mo (Free), 5M (Pro/Team); 200 concurrent connections (Free), 500 (Pro/Team) | $2.50/1M messages; $10/1,000 peak concurrent connections above free | Only relevant if a live-update mechanism is ever built | **MEASURED** documented pricing; **not applicable** to the current or proposed architecture, which is request-driven, not push-based |
| **Resend** | 3,000 emails/mo, capped 100/day | Pro $20/mo: 50,000 emails ($35/mo at 100,000). Scale $90/mo: 100,000 emails, scaling to $1,150/mo at 2.5M. Overage on paid tiers: $0.90/1,000 extra; free tier simply fails sends past the cap, no overage charge | Seeder count × outreach cadence + transactional volume — **independent of visitor/map traffic** | **MEASURED** from current public pricing (multiple consistent sources; not independently cross-checked against Resend's own pricing page directly) |

**Not independently verified, carried forward as open items:** this project's actual Supabase plan tier, spend-cap setting, *and* the configured dollar value of that cap if one exists; whether any Mapbox account-level spending cap exists; PostGIS's actual enabled/disabled state on this specific Supabase project.

### 5.2 Session model, bandwidth vs. origin egress vs. compute, and the honest crossover

**Three cost dimensions are distinct and must not be collapsed into one "bandwidth" number**, as the prior edition of this document implicitly did:

1. **Netlify delivery bandwidth** — the bytes Netlify's edge sends to a visitor's browser. This happens on **every request**, regardless of whether that request was served from Netlify's CDN cache or required a fresh origin fetch. It scales with **total requests × response size**, essentially independent of cache-hit rate.
2. **Supabase origin egress** — the bytes Supabase sends to the Netlify function. This happens **only on a cache miss** (when the CDN edge doesn't have a fresh cached copy and the function actually runs a query). It scales with **cache misses × response size**, which can be dramatically smaller than total requests under heavy concurrent traffic and well-chosen cache keys (§4.2(a)) — many visitors sharing one cache window means many requests, but far fewer origin hits.
3. **Netlify function compute** — billed per GB-hour, also incurred **only on a cache miss**, since a cache hit is served at the edge without the function running at all.

At **low traffic** (few requests per cache window), effective cache-hit rate is low and dimensions 1 and 2 converge — nearly every request is also a miss. At **high traffic**, they diverge sharply, and tile-aligned cache keys (§4.2(a)) are what makes that divergence actually happen rather than remaining theoretical.

**Canonical session model** (stated once, used consistently below; **ESTIMATED** where the new endpoint doesn't exist yet, carrying forward `FLIGHT-READINESS.md`'s own 1.2–1.5 map-opens-per-unique-visitor/month estimate unchanged):

| Architecture | Per-session request pattern |
|---|---|
| **Current** | 1 full state-scoped `/api/listings` fetch (size = listings-in-that-state × ~195 bytes/listing gzip, the **MEASURED** Oregon rate). |
| **Proposed** | 1 opening-view aggregate fetch (coarse zoom, precomputed) + ~3 exploration fetches as the visitor pans/zooms (mix of aggregate/individual-point, averaged) **+**, because §4.3 keeps the old endpoint in active use for deliberate structured browsing, an estimated **15% of sessions** also trigger one full state/county fetch via the *existing* endpoint, at its unchanged cost **+** an estimated **25% of sessions** trigger one on-demand detail fetch (~0.5 KB gzip) **+** an estimated **10% of sessions** trigger one search call (~1–3 KB gzip). |

**Illustrative per-session cost, today's scale (Oregon-weighted, since most listings and most sessions concentrate there):**

- Current: ≈ 99,787 B gzip (**MEASURED**, one full Oregon fetch).
- Proposed: ≈ (1 opening fetch, ~8–12 KB) + (3 exploration fetches, ~8 KB average each ≈ 24 KB) + (0.15 × 99,787 B ≈ 15 KB expected) + (0.25 × 0.5 KB) + (0.10 × 2 KB) ≈ **~48–50 KB**, roughly **half** of the current figure, under these stated assumptions. **ESTIMATED**, not measured.

**So: yes, the proposed architecture is modeled to reduce resource consumption even at today's listing count — but only by roughly 2×, not by an order of magnitude, and that conclusion is sensitive to the exploration-fetch-count and per-fetch-size assumptions above, which are estimates because the endpoint doesn't exist to measure.** This is the honest answer to whether a near-term win exists: a real but modest one, not a dramatic one — the dramatic win is in the *growth curve*, not today's bill.

**Sensitivity / crossover check against a pessimistic assumption:** suppose real usage involves more, or larger, exploration fetches than assumed above — say the proposed architecture's per-session cost turns out flat at something like 100–150 KB in practice (a genuinely pessimistic case, near the top of what the response-size ceiling in §4.2(c) would allow for a chatty session). Even then, the crossover — the per-state listing count at which the *current* architecture's linearly-scaling cost (listings × ~195 B) would exceed that flat figure — works out to roughly **listings-in-state ≈ 100,000–150,000 ÷ 195 ≈ 515–770 listings**, which is close to **today's actual Oregon count (511)**. In other words: **even under a pessimistic reading of the proposed architecture's near-term cost, the crossover point is close to where the single largest state already is today, not a distant future scenario.** This is presented as a sensitivity bound, not a precise prediction, but it meaningfully weakens any argument that this work should wait for a much larger scale to be justified.

**Listing-count scaling of a single full-state fetch (current architecture only), using the measured gzip rate of ~195 bytes/listing:**

| Total listings (one state) | Gzip payload per full-state fetch |
|---|---|
| 608 (today, Oregon-scoped) | 99,787 B (**MEASURED**) |
| 10,000 | ~1.9 MB (MODELED, linear extrapolation) |
| 100,000 | ~19 MB (MODELED) |
| 1,000,000 | ~195 MB (MODELED) — no realistic visitor should receive 195 MB to look at a map |

**The same case under the proposed architecture:** the dominant low/mid-zoom response is bounded by what's visible on screen and, for the coarsest bands, by the precomputed aggregate (§4.2(i)) — **ESTIMATED** at roughly 10–30 KB gzip regardless of whether the underlying table holds 608 or 1,000,000 rows. The high-zoom/individual-point case scales with listings-in-a-small-bounding-box, which stays small by construction (a city block doesn't suddenly contain 100,000 listings) and is hard-capped regardless (§4.2(c)).

**Database computation on cache misses, specifically at the coarsest zoom bands, without the §4.2(i) precompute fix:** a live grid-snap `GROUP BY` over all active listings, even producing a small output, still does work proportional to total active listings on every miss. At 1,000,000 listings, that is a query touching on the order of a million indexed rows per execution — on Supabase's shared-CPU compute tiers, likely still sub-second individually, but run repeatedly under sustained national-zoom traffic this becomes a continuous, additive compute cost distinct from the bandwidth already modeled above. **This is exactly the scenario §4.2(i)'s small precomputed aggregate, refreshed every few minutes, avoids entirely** — every request at that zoom band then reads a tiny table, regardless of hit or miss. This is **MODELED/reasoned**, not measured against data that doesn't exist.

**Monthly traffic × listing-count matrix — Netlify delivery bandwidth (every request) vs. Supabase origin egress (cache misses only, assuming a representative ~70% cache-hit rate at moderate-to-high traffic once tile-aligned keys are in place — itself an ESTIMATE, not a measurement):**

| Listings | Traffic/mo | Current — Netlify bandwidth (≈ Supabase egress too, since cache-hit rate is low at this request pattern) | Proposed — Netlify bandwidth (all requests) | Proposed — Supabase origin egress (≈30% of requests, cache misses only) |
|---|---|---|---|---|
| 608 (today) | 1,000 | ~100 MB | ~50 MB | ~15 MB |
| 10,000 | 10,000 | ~19 GB | ~5–10 GB | ~1.5–3 GB |
| 100,000 | 100,000 | ~1.9 TB — not viable on current plans | ~50–100 GB | ~15–30 GB — comfortably within Supabase Pro's included 250 GB |
| 1,000,000 | 1,000,000 | ~195 TB — not viable on any plan without the architecture change | ~500 GB–1 TB — likely requires a Netlify bandwidth-credit purchase even under the proposed architecture | ~150–300 GB — near or slightly above Pro's included egress |

All figures above **MODELED/ESTIMATED** except the 608/1,000 row's current-architecture figure, which is grounded in the **MEASURED** per-listing rate. The qualitative conclusion: **Netlify bandwidth still scales with traffic under either architecture — that cost never fully disappears, since every visitor's browser must receive *something*. What the proposed architecture changes is decoupling that cost from total listing count, and sharply reducing the Supabase-origin-specific cost via genuine cache reuse, which the current architecture's low effective cache-hit rate (one unique-enough request per visitor per state) does not achieve today.**

### 5.3 Surge scenario

Model: a sudden 10×–50× traffic spike within days (press coverage, a viral share, a partnership announcement) against **today's** architecture, at today's listing count:

- **Netlify is the sharpest real risk, and it is not primarily a cost risk — it's an outage risk.** With auto-recharge disabled (confirmed current setting), exhausting the 1,000-credit monthly allotment **pauses the entire site**, not just one feature. A 10–50× spike against the current ~200–300 credits/month baseline usage is well within range of crossing that line inside a single billing period. This is already named in `FLIGHT-READINESS.md` §6/§7 and is restated here because it remains the single most time-sensitive item in this entire assessment.
- **Mapbox has no hard spending cap and bills automatically past free tiers**, but even at the (now largely fixed) old 5× geocoding ratio, 1,000,000 map opens/month projected to roughly $5,450/month — a real number, but not an outage, and smaller than Netlify's pause risk in practical terms.
- **Supabase's behavior under surge depends entirely on the still-unverified plan tier and, separately, the still-unverified spend-cap value.** Free tier has no paid overage at all — it simply enforces its limits and requests fail or degrade past them. Pro's spend cap being "on" bounds exposure to *whatever dollar figure it's actually configured to* — a real mechanism, but **not a verified maximum** until that figure is confirmed. Describing either Netlify auto-recharge or Supabase's spend cap as guaranteeing a specific ceiling, without checking the actual configured values, would overstate what's currently known.
- **The architecture change in §4 directly reduces this risk's severity** (the same surge consumes meaningfully fewer Netlify/Supabase bytes per §5.2), but does not remove the need for an explicit decision about Netlify auto-recharge before any planned traffic event, nor the need to finally verify both the Supabase plan tier and the actual spend-cap figure.

### 5.4 What grows with traffic, what stays flat, where caching helps most

- **Grows with traffic, decoupled from listing count under the proposed architecture:** Mapbox web map loads; Mapbox Temporary Geocoding (pan/zoom); Netlify delivery bandwidth (never fully disappears — every visitor still receives bytes — but per-visitor bytes stop scaling with total listings).
- **Grows with listing count, roughly independent of traffic:** Mapbox Permanent Geocoding (seeding pace); Supabase database storage size.
- **Grows with both, multiplicatively, under the current architecture — and is the one thing the proposed architecture converts into "grows with traffic, and much more slowly with listing count":** Supabase origin egress specifically, via the cache-hit-rate mechanism in §5.2.
- **Stays essentially flat regardless of either:** Resend; the live visitor counter (cheap today, §3.2 makes it cheaper under concurrent polling, with "stays cheap at huge scale" remaining an assumption worth a later check if ever observed to slow).
- **Where shared caching matters most:** the coarsest-zoom illumination view, because it is requested in an essentially identical shape by every first-time visitor regardless of how many there are, and because §4.2(a)'s tile-aligned keys are specifically what makes that reuse actually happen rather than remaining a theoretical benefit.

### 5.5 Spending safeguards and graceful degradation

- **Verify the Supabase plan tier, the spend-cap setting, and — specifically — the configured dollar value of that cap, not just whether it's toggled on.** This remains the single largest unverified fact in this cost picture, and this revision is explicit that "spend cap on" alone does not establish a known maximum.
- **Decide, explicitly, on Netlify auto-recharge before any planned traffic event** — the trade-off is a bounded-but-not-fully-verified cost (auto-recharge on, actual ceiling depending on configured recharge limits) versus an unbounded-duration outage (auto-recharge off, credits exhausted). A decision for Ren, not a technical recommendation this document makes on her behalf, and not describable as a guaranteed-safe choice either way without checking the actual configured limits.
- **Cap response size defensively on every public endpoint** (§4.2(c)), regardless of query correctness — cheap insurance against an unexpectedly large request.
- **Design the new endpoint to degrade to the precomputed coarse-zoom snapshot (§4.2(i)) rather than fail outright** under load for the bands it covers; for other bands, a stale cached response is an acceptable fallback over a failed one.
- **Set a Mapbox account-level usage alert/cap directly in the Mapbox dashboard** if one is available — not verifiable or settable from this codebase.
- **Watch the existing `FLIGHT-READINESS.md` §6 thresholds** — this document doesn't replace that tracking, it adds reasons those numbers should look better once §6's Phase B ships.

---

## 6. Phased implementation recommendation

### Phase A — immediate, independent fixes (§3). **Implemented and locally verified 2026-12-08; awaiting approval to deploy.**

- Trim `PUBLIC_LISTING_FIELDS`: `outreach_notes`, `bounce_info`, `manual_outreach_at` removed outright from the SELECT (`app/api/listings/route.ts`); `steward_email` is now stripped from each response row, server-side, whenever that listing's `no_public_email` is true. `outreach_status` and `outreach_methods` were left untouched — not named for removal.
- Found and fixed a real dependency this would otherwise have broken: the public "Suggest an edit" page (`/edit/[id]`) reads these same fields from the public `/api/listings` response to pre-fill its form — including for an *authenticated seeder* editing their own placed listing, whose save action writes `steward_email` straight back to the database. Left as-is, the seeder would have seen a blanked `steward_email` field and could have silently overwritten a real address with an empty one. Fixed by extending `app/api/seeder/check-edit` (already an authenticated, session-gated route) to return the full field set when it confirms the caller is the placing seeder, and having the edit page source these specific fields from that authenticated response instead of the public one in that case only.
- Changed `/api/listings/count`'s `Cache-Control` from `no-store` to `public, s-maxage=30, stale-while-revalidate=60` — the same pattern already proven on `/api/listings` (§3.2).
- `npx tsc --noEmit`, `npx eslint`, and `npx next build` all pass clean. One pre-existing, unrelated lint error (`locationsMap` could be `const`) was found in a file this work touched but was not introduced by it and was left alone, per the explicit instruction against unrelated changes.

**Local verification — 18/18 checks passed**, run against a local dev server with disposable fixtures (two test listings — one `no_public_email: false`, one `true` — one test seeder, a real signed session cookie minted the same way the login flow does; all deleted and confirmed removed afterward):
- [x] A fresh, unauthenticated `GET /api/listings` response contains none of `outreach_notes`, `bounce_info`, `manual_outreach_at` — confirmed against the full raw response text, not just the test rows.
- [x] `outreach_status` and `outreach_methods` remain present and correct — confirming the fix didn't over-remove.
- [x] The listing with `no_public_email: false` includes `steward_email`; the one with `no_public_email: true` omits the key entirely (not just nulls it).
- [x] The `no_public_email` boolean itself remains present on both — it was never the field being restricted.
- [x] `GET /api/listings/count` returns the new `Cache-Control` header and a correct, real count.
- [x] An authenticated request from the real placing seeder (valid signed session cookie) to `/api/seeder/check-edit` returns the real `steward_email`, `outreach_notes`, `bounce_info`, and `manual_outreach_at` for their own listing, even though `no_public_email` is true — confirming the authorized administrative workflow keeps full access.
- [x] The same endpoint with no session cookie at all returns `isPlacingSeeder: false` and none of the privileged fields — confirming nothing leaks to an unauthenticated caller through that path either.
- [x] All disposable fixtures (two listings, one seeder) deleted and confirmed gone by re-querying; the live listing count reverted to its exact pre-test baseline (608).

**Not yet verified:** behavior through Netlify's actual CDN edge (genuine cross-visitor cache sharing can only be confirmed once deployed — local dev has no CDN layer in front of it); a visual click-through of the `/edit/[id]` page's seeder-outreach display in a browser (the underlying data path was verified directly via the API, not through the UI).

**Deployment requirements:** no database migration, no schema change, no new environment variable, no infrastructure change — a pure application-code deploy (push to `main`, Netlify auto-deploys). No coordination ordering concerns like the flagging work had, since nothing here changes a database function signature or a contract any other in-flight deploy depends on.

### Phase B — the geographic architecture (§4). **Database/API layer and app code deployed to production 2026-12-04, live-verified. WebGL rendering wiring and all browser-level verification remain outstanding — not started. Feature flag off.**

- Enable/confirm PostGIS on the Supabase project; add the GiST spatial index. — **Done, locally.** Verified against a local Postgres 18 + PostGIS 3.7 + PostgREST 16.6 stack (Homebrew, disposable, never shipped), not against the real Supabase project.
- Define the zoom bands and the tile-aligned cell scheme for cache keys (§4.2(a)). — **Done** (`cell_size_for_band`, `snap_to_grid` in the migration).
- Build the small precomputed aggregate for the coarsest zoom band, with a periodic refresh (§4.2(i)). — **Done.** `illumination_coarse_cache` + `refresh_illumination_coarse_cache()`. Measured at 18 cells for today's 608-listing scale vs. 381 cells at a 100,611-row synthetic stress test (164× more listings → ~21× more cells) — concrete evidence for the "bounded response size does not imply bounded database work, but this specific design still keeps the work small" claim. The stress-test refresh itself took 72ms.
- Build the new viewport/zoom endpoint, with the response-size cap and fallback and the canonical "illuminated points" source. — **Done.** `GET /api/map/illumination` (`app/api/map/illumination/route.ts`); band 0 reads the precomputed cache directly, band 1 calls `illumination_clusters_mid`, band 2 calls `illumination_points_in_view` and falls back to the band-1 cluster shape for the same viewport when the response would exceed the row cap, rather than truncating silently.
- Build the detail and search endpoints (§4.3). — **Done.** `GET /api/listings/[id]` (`get_listing_detail` RPC — the three restricted fields are absent from its return type entirely, not just nulled; `steward_email` masked per `no_public_email`) and `GET /api/search?q=` (`search_listings` RPC, query length clamped 2–100 chars).
- Wire `MapClient.tsx`'s rendering to the new endpoint. — **Not done.** Scoped out this pass — see "Outstanding" below.
- **Remove the auto-fetch-on-mount trigger for the full state/county dataset and gate it behind an explicit user action.** — **Done**, minimally. `MapPageClient.tsx`'s mount-time URL-sync effect (the one passive call site, out of six total call sites of `ensureStateLoaded` in the file) is now gated behind `ILLUMINATION_LAYER_ENABLED` (`app/components/mapIlluminationConfig.ts`, default **off**); the other five call sites (`handleGoHome`, `handlePinSelect`, both `RegionSelector.onStateChange` handlers) already fire only from an explicit user action and were deliberately left unconditional. With the flag off, today's production behavior is byte-for-byte unchanged.
- Make the configured default region the opening view for the illumination layer only. — **Not done.** `DEFAULT_ILLUMINATION_REGION` (`"Oregon"`) exists as a named constant in the new config file but is not yet read by any first-open camera logic — there is no illumination-layer rendering yet for it to govern.
- Apply client-side request cancellation and settled-camera fetching (§4.2(d), §4.2(e)). — **Built, not wired in.** `app/components/useIlluminationLayer.ts`: a 300ms settle debounce before any fetch fires, and `AbortController.abort()` on both a newer viewport superseding an in-flight request and on unmount. Not yet called from `MapClient.tsx`, so this can't be exercised end-to-end yet.
- Netlify scheduled refresh of the coarse cache. — **Done, not deployed.** `netlify/functions/illumination-cache-refresh.mts`, hourly, mirrors the existing `seeder-outreach.mts`/`email-queue-worker.mts` pattern exactly (own Supabase client, `export const config: Config = { schedule: "@hourly" }`). Netlify only registers a function's schedule at deploy time, so firing can't be confirmed locally.

**Deployment sequencing, backup, and the exact rollback procedure are now their own documents, not repeated here:** `docs/PHASE_B_DEPLOYMENT_CHECKLIST.md` (why app code must deploy before the migration, the full pre-flight verification record including the lights-counter and illumination-caching fixes found during that review, and the rollback steps) and `docs/DATABASE_BACKUP_RECOVERY.md` (the backup/recovery procedure — read before touching production, since the most recent real backup found anywhere is already over three months old).

**Local verification — 10/10 route-level checks passed**, run by importing the route handlers' exported `GET` functions directly (no Next.js server; Route Handlers are plain async functions) against the same local PostGIS stack, with synthetic-only fixtures:
- [x] Band 0 (coarsest) returns cluster data read from the precomputed cache.
- [x] Band 1 (mid) returns live, GiST-indexed cluster data.
- [x] Band 2 (finest) over a sparse area returns individual points, no fallback.
- [x] Band 2 over a deliberately dense area (synthetic stress fixture) falls back to the band-1 cluster shape instead of truncating — `exceeded` correctly triggers the fallback.
- [x] Missing bbox parameters return 400 (this caught a real bug — see below).
- [x] The detail endpoint masks `steward_email` for a `no_public_email` listing and never includes `outreach_notes`/`bounce_info`/`manual_outreach_at` in its response shape at all.
- [x] The detail endpoint 404s for a nonexistent id.
- [x] Search returns matching results for a real query.
- [x] Search returns an empty array (not an error) for a too-short query.
- [x] `npx tsc --noEmit`, `npx eslint`, and `npx next build` all pass clean across every file this phase touched or added, including the gated `MapPageClient.tsx` edit; the one pre-existing, unrelated lint error noted under Phase A is still the only one outside this phase's scope.

**Bugs found and fixed during this work** (none shipped — caught locally before being called a finding):
- All four new RPCs initially ran as `SECURITY INVOKER` (Postgres's default); once `anon`'s direct `SELECT` on `listings` is revoked, calling them as `anon` failed the same way `flag_listing` originally did, for the same reason. Fixed with `SECURITY DEFINER SET search_path = public` on all four, baked directly into the migration.
- `Number(searchParams.get("minLng"))` silently returns `0` (a "valid" number) for a missing parameter rather than `NaN`, so the intended 400-for-missing-params check never ran. Fixed by converting absence to `NaN` explicitly before validating.
- `GRANT SELECT ON illumination_coarse_cache` had been granted implicitly assumed covered by the function `EXECUTE` grants, but band 0 reads that table directly, not through an RPC — missing the table-level grant caused a 500 for `anon`. Fixed by adding the explicit grant to both the live test database and the migration file.
- (Pre-deploy safety review, 2026-12-09) The lights counter (`/api/listings/count`) ran a `head: true` count against the **anon** client — still requires table-level SELECT in Postgres regardless of `head: true`, so it would have broken the instant this migration's anon-SELECT revoke took effect. Fixed with a new `get_active_listings_count()` function, same `SECURITY DEFINER` pattern as the rest, added to this same migration before any deploy — re-verified end-to-end (anon succeeds via the function, fails directly against the table, matches the `status = 'active'` filter exactly).
- (Pre-deploy safety review, 2026-12-09) `/api/map/illumination` had the same missing-`Netlify-Vary` gap as `/api/listings`'s state-caching finding (`docs/PROJECT_GUIDE.md` §4.1) — without it, every visitor's viewport would collapse onto whichever one got cached first, a correctness bug (wrong map data shown), not just a missed optimization. Fixed with `Netlify-Vary: query=minLng|minLat|maxLng|maxLat|zoomBand` on all three bands before this route ever shipped. A separate, still-open caveat remains: real cross-visitor cache *sharing* at bands 1–2 additionally requires the bbox params themselves to be quantized to a shared grid before reaching this route — two different visitors' raw, per-pixel viewport floats will essentially never collide, so today's shared-caching benefit is effectively confined to band 0 (which reads the small precomputed table). This is a genuine gap against §4.2(a)'s tile-aligned-cache-key design, not yet closed — `snap_to_grid` currently only shapes the *cluster centers* returned by the aggregation query, not the *cache key* of the request itself.

**Production deployment, 2026-12-04 — app code first, then the migration, per the deployment-order rule, both live-verified:**

- App code (921a1c2, 744ab55) deployed and confirmed live via an external signal (new routes going 404 → live) before the migration ran; all pre-migration checks passed (state caching, privacy fields, counter fallback, existing map/homepage).
- **A real permission gap was found during pre-apply review of the exact SQL before it was ever run against production, not after a break.** This Supabase project applies `ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES/FUNCTIONS TO anon, authenticated, service_role` for the role that creates new objects — confirmed directly in the real production database dump during backup/restore testing, not assumed. Because the SQL Editor runs as `postgres`, every `CREATE TABLE`/`CREATE FUNCTION` in this migration silently carried the full privilege set to `anon`/`authenticated` the instant it ran, regardless of what the migration explicitly granted — and `REVOKE ... FROM PUBLIC` does not undo this, since the default grant lands on the named roles directly, not through `PUBLIC`. Three objects were affected:
  - `illumination_coarse_cache` — carried `INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` for `anon`/`authenticated` in addition to the intended `SELECT`. Fixed with `REVOKE ALL ... FROM PUBLIC, anon, authenticated` before re-granting exactly `SELECT`.
  - `refresh_illumination_coarse_cache()` — `anon`/`authenticated` retained direct `EXECUTE` despite the `FROM PUBLIC` revoke already in the migration. Fixed with an additional `REVOKE EXECUTE ... FROM anon, authenticated` (the function owner keeps implicit execute automatically — Postgres doesn't let `REVOKE` strip that).
  - `illumination_points` (the view) — **a previously-unchecked exposure**, found only because the question was asked explicitly: confirmed live, pre-fix, that `anon` could `SELECT * FROM illumination_points` directly via Supabase's Data API, bypassing the `SECURITY DEFINER` functions that are meant to be its only access path. Fixed with `REVOKE ALL ... FROM PUBLIC, anon, authenticated`. (`INSERT`/`UPDATE`/`DELETE`/`TRUNCATE` privilege bits were also present by the same mechanism but structurally blocked regardless — Postgres refuses writes through a `UNION ALL` view — confirmed directly; the revoke removes the unused bits anyway rather than relying on that incidental protection.)
  - All three fixes were added inside the migration's own transaction, before `COMMIT`, retested end-to-end against a disposable local database configured with the exact same default-privilege rule (full regression — nothing else broken), then applied to production and re-verified live: every direct-access path now correctly returns Postgres error `42501` (permission denied), confirmed via the public REST API with the anon key; every intended path (the counter RPC, the four illumination/detail/search functions, the coarse cache's own `SELECT`) still works.
- Migration applied to production; `coarse_cells = 14` at today's scale (consistent with the ~18-cell estimate from local testing).
- Full post-migration live verification passed: direct anon/REST access to `listings`, `illumination_coarse_cache` writes, `illumination_points`, and `refresh_illumination_coarse_cache()` all correctly denied; public listing access and email-visibility masking unaffected; state-specific caching still correct; the counter now resolves via its primary RPC path; the illumination, search, and detail endpoints all return correct real data; map and homepage unaffected.
- **Two checks deliberately not performed live against production, by design, not oversight:** listing submission and authenticated seeder editing were not exercised with real production writes — this migration does not touch the `listings`/`listing_locations` write grants or any seeder-related object at all, so there is no plausible mechanism by which it could have affected either, and creating synthetic production data purely to re-confirm an unrelated, unchanged path was judged not worth the cleanup burden it would create. The scheduled cache-refresh function's actual 12:00pm run could not be confirmed from here either — Netlify correctly returns `403` on an attempt to invoke a scheduled function directly — that one's confirmable only via the Netlify dashboard's function logs.

**Outstanding — explicitly not attempted this pass, not a scope judgment call to skip quietly:**
- **Wiring cluster/point data into `MapClient.tsx`'s actual glow/halo/core WebGL rendering**, and any visual confirmation of it (no cluster jumping on pan, correct glow density, etc.) — there is no reliable browser-automation tool available in this session to verify rendering changes visually, and shipping an unverified rendering change would contradict "do not deploy" in spirit even before the letter. This is the single largest remaining piece of Phase B.
- Cross-visitor CDN cache-hit sharing at the coarsest band — can only be confirmed against Netlify's real edge, same caveat as Phase A's CDN finding.
- Grid-snap visual stability under real pan/zoom, and multi-location point-counting against a real multi-location production listing — both are guaranteed by construction (`snap_to_grid`'s floor-based determinism; the `illumination_points` view's UNION-based single source of truth) but neither has been empirically re-confirmed through a browser against live production-shaped data.
- Rapid-panning request-cancellation behavior end-to-end — the mechanism (`useIlluminationLayer.ts`) exists but has no caller yet to exercise it against.

**Acceptance criteria**, reassessed against what's actually been verified:
- [x] The coarsest-zoom response's underlying computation reads the precomputed aggregate, not a live scan, on a cache miss — confirmed directly (band 0 queries `illumination_coarse_cache`, never the live aggregation path).
- [x] No single response from the new endpoint exceeds the defined row-count cap — confirmed against a deliberately dense synthetic test area; it falls back rather than truncates.
- [x] Search returns matching listings independent of any viewport/zoom concept — confirmed (the search endpoint takes no bbox at all).
- [ ] Opening `/map` triggers only the illumination-layer request on mount, with no full-dataset request — the gating is in place and passes `tsc`/`eslint`/`build`, but no illumination-layer request yet exists to replace it with (MapClient isn't wired), and this has not been exercised in a browser.
- [ ] Panning and zooming never trigger the full-dataset request — not yet exercisable; no pan/zoom-driven fetch exists yet.
- [ ] Shared cache-hit behavior across visitors at the coarsest band — requires the real Netlify/Supabase edge; not verifiable locally.
- [ ] No visible cluster movement/split/merge from grid-snap alone — guaranteed by construction, not browser-verified.
- [ ] Multi-location listings counted exactly once per real location — guaranteed by construction (the `illumination_points` view), not re-verified against a real multi-location listing.
- [ ] A geographic cell with at least one real, active listing never renders as fully unlit — guaranteed by construction (no `HAVING` threshold anywhere in the aggregate queries), not browser-verified.
- [x] The state/county picker, list view, filters, and direct links continue to work exactly as before — unaffected by this phase's changes, since `/api/listings` and all five explicit-action call sites of `ensureStateLoaded` are untouched; the one touched call site is gated behind a flag that defaults off.
- [ ] Rapid, repeated panning does not leave a backlog of in-flight/discarded requests — the cancellation mechanism exists (`useIlluminationLayer.ts`) but has no caller yet.

### Phase C — explicitly deferred; revisit only once a named threshold is crossed

- **Vector tiles / Mapbox Tiling Service** — once total active listings crosses roughly **50,000–100,000**, and/or monthly map opens crosses the **200,000–300,000** range `FLIGHT-READINESS.md` already names for re-evaluating Mapbox's own pricing tier.
- **Supabase connection-pooling upgrade (Pro → Team)** — once concurrent-connection errors are observed, or sustained concurrent sessions are projected to approach Pro's 200-connection pooled limit.
- **Any CDN layered in front of Netlify** — not recommended now or as a future default; Netlify's own documentation advises against it.
- **"Near Me"** — a decided deferral for this phase (§4.5), not a resourcing judgment call.
- **A dedicated cached counter mechanism beyond Phase A's header change**, only if the underlying `COUNT(*)` query is ever actually observed to slow down.

**Measurable thresholds that should trigger revisiting this document:**

| Metric | Threshold | Action |
|---|---|---|
| Active listings in a single state | ~5,000–10,000 | Re-measure even the proposed architecture's high-zoom case; consider widening the default-region config sooner than planned |
| Total active listings | ~50,000–100,000 | Revisit vector tiles (Phase C) |
| Monthly map opens | ~200,000–300,000 | Same threshold `FLIGHT-READINESS.md` names for re-evaluating Mapbox pricing tier; also the Phase C vector-tile trigger |
| Concurrent Supabase connections | Approaching Pro's 200-pooled-connection limit | Upgrade compute/pooling tier before, not after, errors appear |
| Coarsest-zoom-band compute, if ever measured | Precomputed-refresh job duration or lag becomes noticeable | Shorten or optimize the refresh, before considering vector tiles solely for this reason |
| Netlify credits remaining | 500 / 250 (already-established thresholds) | Already tracked in `FLIGHT-READINESS.md` §6 |

---

## 7. Decisions requiring Ren's approval

1. **Whether to proceed with Phase A, Phase B, both, or neither, and on what timeline** — this document remains assessment and planning only; nothing has been built.
2. **The three-field privacy removal and the `steward_email`/`no_public_email` server-side enforcement (§3.1)** — a small, independent change worth explicit sign-off given it touches a public API contract, even though no functionality is lost anywhere already built.
3. **The initial value of the configurable default region (§4.5)** — Oregon, Pacific Northwest, or something else — and the mechanism for updating it later (a config value Ren can change directly, vs. requiring a code change each time).
4. **Grid-snap aggregation vs. a more visually-refined clustering algorithm** for the illumination layer (§4.2(f)) — this document recommends grid-snap specifically for its stability property, not only its cost, but the aesthetic bar is ultimately a product/design call.
5. **Netlify auto-recharge: on or off** — a trade-off between a cost whose actual ceiling depends on configuration not yet verified, and an outage of unbounded duration. Not a decision this document can make safely on Ren's behalf.
6. **Verifying, and if needed changing, the Supabase plan tier and the actual configured spend-cap dollar value** — an account-level action outside this process's visibility or authority.
7. **Whether vector tiles are ever the right long-term direction, or whether PostGIS aggregation should simply keep scaling with better queries and indexes** — deferred until the named thresholds are crossed; the underlying judgment about building ahead of versus responding to evidence is Ren's, consistent with the explicit instruction not to overengineer for hypothetical scale.
8. **Confirmation of state-before-county ordering in the current picker UI** — flagged as not independently re-verified this pass; worth a quick direct check before or during Phase B.
