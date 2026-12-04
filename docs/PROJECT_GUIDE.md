# Canary Commons — Project Guide

**Status:** living document — the single authoritative reference for what Canary Commons is, what's built, what's in progress, and what's next.
**Last updated:** 2026-12-08
**Supersedes:** `PROJECT_MAP.md` (architecture snapshot, frozen 2026-04-16) and the ongoing-status role of `PROJECT_STATE.md` (changelog, frozen 2026-08-10). Both are preserved as historical records — see [Document map](#document-map) — but this file is now where current architecture, status, and outstanding work live.

This document was produced by reconciling every existing project doc against the live codebase, the live Supabase schema (verified by direct introspection, not assumed from migration files), and the full git history. Where a claim in an older doc — including an earlier edition of this one — turned out to be stale or contradicted by the actual code, this document follows the code and says so. Updated same-day following a second pass that corrected two findings from the first edition and completed the map-listing-API and Supabase-grants work described in §4/§6.

---

## Table of contents

1. [Project overview](#1-project-overview)
2. [Complete functionality inventory](#2-complete-functionality-inventory)
3. [Current development status](#3-current-development-status)
4. [Outstanding work](#4-outstanding-work)
5. [Infrastructure and operating readiness](#5-infrastructure-and-operating-readiness)
6. [Recent development — seeder compensation, content management, and auth (2026-12-02 to 2026-12-08)](#6-recent-development--seeder-compensation-content-management-and-auth-2026-12-02-to-2026-12-08)
7. [Ongoing maintenance convention](#7-ongoing-maintenance-convention)
8. [Document map](#document-map)

---

## 1. Project overview

### 1.1 Purpose

Canary Commons is a living map of regenerative, life-supporting places and projects — businesses, organizations, and efforts — across North America and beyond. It operates under Awakening Regeneration LLC, founded by Ren Madrone.

The core thesis: attention is a generative resource. What people give their attention to grows. Canary Commons redirects attention toward life-supporting work that is otherwise hard to find — both for the people doing that work and the people looking for it. It is explicitly **not** a directory, a marketplace, or a ranking system.

### 1.2 Guiding principles

These recur across the codebase's design choices and are worth naming explicitly, because they explain *why* several features are built the way they are rather than the more obvious way:

- **Guide, don't control; reveal, don't rank; invite, don't require.** No pay-to-play, no competitive ranking between listings, no gatekeeping on who can appear.
- **The platform is relational, not transactional.** Placing a business on the map is a gesture; removing one is too, and removal has to honor *who* is asking and *what they mean* — see the opt-out model in §2.6 and `OPT_OUT_LAYERS.md`, which is the clearest single expression of this principle in the system's design.
- **Never assume payment from elapsed time.** Seeder compensation is confirmed only from real Stripe events, never projected from a calendar — a hard financial-integrity rule established explicitly in the compensation system (§6).
- **Governance favors immediacy over review queues** for the parts of the system Ren and her one trusted contributor (Lucia) operate directly (listings, Online Resources via contributor accounts) — moderation happens after the fact via community flagging, not a pre-publication gate.
- **Honest uncertainty over confident guessing**, especially with money and attribution — conflicting referral signals are never auto-resolved; ambiguous refund matches are skipped and logged rather than guessed at.

### 1.3 Current architecture

**Frontend / server framework:** Next.js (App Router), TypeScript, React 19. Deployed on **Netlify** (Personal plan) at `www.canarycommons.org`, built from this repository's `main` branch via GitHub integration (no Netlify CLI link in-repo — deploys are push-triggered).

**Database:** **Supabase** (Postgres + PostgREST). 38 tables live in production as of this audit (verified by direct schema introspection — see §2 for the full functional breakdown; the historical "23 tables" figure in the old `PROJECT_MAP.md` is stale). All server-side writes go through a service-role Supabase client (`app/lib/supabaseAdmin.ts`); RLS is enabled with no policies on sensitive tables (default-deny for `anon`/`authenticated`), with explicit `REVOKE ALL` as defense-in-depth. `service_role` bypasses RLS and grants entirely by Supabase's own platform design — this is why every financial and admin table is accessed exclusively through server-side API routes using that key, never directly from the browser.

**External services:**

| Service | Role |
|---|---|
| **Netlify** | Hosting, API routes as functions, three scheduled functions (outreach cadence, email-queue worker, synonym digest) |
| **Supabase** | Postgres database, PostgREST API |
| **Stripe** | Founding Steward subscriptions + one-time gifts |
| **Resend** | All transactional and outreach email, rate-aware (see §2.5) |
| **Mapbox** | Map tiles (GL JS) + Geocoding API (Temporary and Permanent tiers, token-separated — see §5) |
| **Cloudflare** | DNS, SSL, mail routing (forwards `canarycommons.org` addresses to Proton) |
| **Awin** | Affiliate network behind the Online Resources revenue model |

No separate CMS, no analytics platform wired in, no CI test suite — correctness is established per-change via `tsc`/`next build` plus live-fixture testing against the real (single) Supabase project; there is no separate staging environment.

**Important operational constraint carried throughout the codebase:** there is no programmatic way to run DDL (schema changes) against production. Every schema change is written as a `.sql` file under `supabase/migrations/` and run manually by Ren in the Supabase SQL Editor. This is why several outstanding items in §4 are marked "requires Ren to run one migration" rather than fully autonomous — the code-side work can be done independently, but production never changes shape without her hand on it.

### 1.4 Important design and operational decisions

- **Seeder/Founder compensation model locked (April 2026, extended December 2026):** single-layer referral — no multi-level structure. 25% of recurring subscription revenue (confirmed-only, capped at 12 months), 15% of one-time gifts. See §6 for the full attribution/conflict/refund model built out in December 2026.
- **Opt-out is two-tiered, not binary** (`OPT_OUT_LAYERS.md`): a soft, unclaimed "stop contacting me via seeder outreach" (blocks seeders only, community submission stays open) versus a hard, claimed-and-declared "we don't want to exist on the commons" (blocks everyone, with a reasoned-override path). This asymmetry is deliberate, not an oversight.
- **Governance model publishes immediately, not via review queue** — a conscious choice reaffirmed during the October 2026 viral-readiness work (rate limits exist to bound *cost and abuse volume*, not to gate publication).
- **Multi-category support uses "matches any" array semantics**, not a single category per listing/resource — chosen in May 2026 specifically because real places don't fit one bucket.
- **Taxonomy (categories, practices) is intentionally duplicated across forms rather than centralized** — a conscious decision (not yet revisited) to let the four taxonomy surfaces diverge if the platform's shape calls for it later.
- **The $12/month step-down mechanic was never built, and as of 2026-12-05 is not currently promised anywhere in live customer-facing copy either** — the display line ("After twelve months, every subscription settles to a $12 base") was deliberately removed from `/founders/join` on 2026-08-09 (commit `f917b7f`, a copy-trimming pass) and never restored. This guide's first edition incorrectly stated the copy was still live — corrected here after direct verification of the current page source and git history. The $12 Stripe Price object may still exist unused; the mechanic itself remains unbuilt, but there is currently no live inconsistency between what the product promises and what it does on this point. See §4.
- **Mailing-address capture is opt-out, not opt-in** (decided June 2026): every contributor gets physical mail by default; declining means email-only, with no digital substitute for the physical letter by design.
- **Seeder sessions: 90 days for the admin account, 30 days for every other seeder** (December 2026) — a deliberately asymmetric decision, scoped to avoid weakening the security posture of the broader seeder population while solving a real daily-friction problem for the one person running the whole system.

---

## 2. Complete functionality inventory

This section reflects what the live code actually does today, verified by direct inspection of `app/` (routes and API handlers), not by trusting any prior doc's description.

### 2.1 Public-facing features

| Surface | Route | What it does |
|---|---|---|
| Homepage | `/` | "Follow the Canary" campaign hero (Oct 2026 rebuild) — a stable starfield from which a subset of lights gathers into a Canary silhouette, honoring `prefers-reduced-motion`. CTA leads to `/map?follow=1`, which shows a dismissible campaign intro layered over the live, fully functional map. The pre-October homepage (state selector + ThresholdMap backdrop) is archived at `archive/homepage-pre-follow-the-canary-2026-10-07/`, not live. |
| About | `/about` | Mission, principles, founder biography (added Nov 2026, with Person/Organization JSON-LD structured data and page-specific metadata — required splitting the page into a server component for metadata plus a client component for the existing interactive content). |
| Map | `/map` | The core surface. Interactive Mapbox map, state/county navigation, listing cards, search with synonym expansion, affiliate (Online Resources) handoff, Story of Place access, Constellation entry point. Desktop: sidebar + map side-by-side. Mobile: map-as-hero full-bleed with a floating top bar and a draggable bottom drawer (rebuilt June 2026; further stability/viewport fixes through Nov 2026). Accepts a `listingId` deep-link param (used by the outreach emails) and remembers the last-visited region client-side. |
| Submit a listing | `/submit` | Public form to add a listing. Rate-limited (20/hr/IP), geocodes via Mapbox (server-only token), checks do-not-list status and duplicates before insert, supports up to 10 locations per submission. |
| Suggest an edit | `/edit/[id]` | Edit an existing listing (public suggestion, or direct save if authenticated as the placing seeder or claimed steward — see §2.3/§2.4). Now includes a working multi-location checkbox (add/remove additional locations) — this was an open gap as of August 2026 and has since been built. |
| Flag a listing | in-map, via popup | Community moderation — `POST /api/listings/flag` calls a Postgres function (`flag_listing`) that hashes the reporter's IP and dedupes per day; auto-hide threshold is enforced inside that function, not in application code, and was not independently re-verified this pass (see §4, low-priority verification item). |
| Online Resources (affiliate directory) | `/support`, `/support/submit` | Curated affiliate directory with an explicit transparency overlay on first visit explaining the revenue model (cookie-gated, 90 days). All outbound links route through `/resource/[slug]` — a CC-owned 302 redirect layer built specifically so Awin's tracking domain, which is on common ad-blocker filter lists, never has to render a page a blocker could flag. |
| Story of Place | `/stories`, `/stories/submit` | Place-based storytelling, state/county picker, moderation via `story_flags` (parallel to listing flagging). |
| Constellation | `/constellation`, `/constellation/[slug]`, `/constellation/submit` | Global inspiration layer. Fully rebuilt August 2026 into a real topic → approach → example hierarchy (`constellation_topics`, `constellation_approaches`, `constellation_examples`, `constellation_example_approaches`, plus `constellation_links` and `constellation_submissions` for link/topic submissions) — the old flat `constellation` table is gone. Drill-down detail view for approaches added November 2026. |
| Founders / Founding Stewardship | `/founders`, `/founders/join`, `/founders/confirmation` | Contribution flow. Three recurring tiers ($18/$28/$42/month, repriced June 2026) plus a standalone one-time-gift path (floor $5, ceiling $499 — above that routes to Bridge the Commons). Unified checkout button handles all three combinations (subscribe only, subscribe + bundled gift, gift only). Captures `?ref=` as durable first-touch attribution (30-day cookie, December 2026 — see §6). |
| Bridge the Commons | `/bridge-the-commons`, `/founders/bridge` | Long-form narrative page (13 tuned slide sections) for the $500+ gift tier, plus an inquiry form that stores to `bridge_inquiries` and notifies Ren. Receiving and crediting a gift is a separate, deliberate admin action — see §6. |
| Contributor-facing Online Resources | `/contributor`, `/contributor/[slug]`, `/contributor/[slug]/submit` | Dynamic, token-based contributor onboarding (built August 2026, `contributors` table) — superseded the earlier hardcoded single-contributor (`contributor_001` / "Lucia") model described in the old `PROJECT_MAP.md`. |
| Install (PWA) | `/install` | Guided "Add to Home Screen" instructions per platform. See §2.7 for what this actually is and isn't. |
| Listing removal | `/listings/[id]/remove`, `/remove/confirm`, `/remove/done`, `/remove/done-permanent` | Token-authenticated self-serve removal flow (soft opt-out) — see §2.6. |
| Legal/meta | `app/sitemap.ts`, `app/robots.ts` | Added Nov 2026, Next.js-native conventions, lists well-known public routes. |

### 2.2 Administrative features

All admin surfaces live under `/[handle]/admin` where `[handle]` is Ren's own seeder handle (`ren`), gated by a three-step check (session cookie → seeder lookup → email match against `ADMIN_SEEDER_EMAIL`) that 404s on any mismatch so the page's existence isn't revealed to anyone else. As of December 2026, a missing session specifically (not a mismatch) redirects to login rather than 404ing — see §6.

| Tab / page | What it does |
|---|---|
| **Seeders** | Create seeders (name + email + handle → sends welcome email), list with placement counts, per-row resend welcome, toggle active/inactive. |
| **Constellation** | Full CRUD for topics, approaches, and examples, including inline editing, ↑/↓ reordering, and an inline approach-picker for attaching examples (built out across August 2026). |
| **Affiliates** | Dynamic contributor onboarding and affiliate-resource management (August 2026), replacing the old hardcoded single-contributor model. |
| **Compensation** | *(New, December 2026 — see §6 for full detail.)* All seeders with rolled-up confirmed/outstanding balances, a flat needs-review list, Bridge the Commons inquiries with a "record received" action, manual in-person attribution, and manual payout recording. |
| **Content editor** (`/admin/edit`) | Edit the seeder welcome email and orientation content, preview before publishing, versioned with restore. See §6. |
| **Content preview** (`/admin/preview`) | Read-only render of the welcome email and orientation exactly as a seeder would see them, without sending anything or touching completion state. |
| Sign out | A real sign-out action exists as of December 2026 (previously there was none). |

### 2.3 Seeder and compensation systems

**Seeder operating surfaces** (`/[handle]/*`, authenticated via magic link):

- **Dashboard** (`/[handle]`) — placements with status badges, recognition credits panel, and (new, December 2026) a full compensation section: confirmed earned, projected-but-not-yet-payable remaining, outstanding balance, payment history, and a per-contribution breakdown. A personalized referral link/QR code panel (built December 2026) sits above it — copy, native share, downloadable QR.
- **Place a listing** (`/[handle]/place`) — single-listing form with do-not-list override flow, auto-geocoding, Email 1 trigger.
- **Bulk placement** (`/[handle]/place/bulk`) — paste a JSON array (max 50), review as editable cards, place one at a time through the same validated pipeline. See `BULK_PLACEMENT_JSON.md` and `GUIDELINES.md` for the exact schema and research workflow.
- **Cross-seeder map view** (`/[handle]/map-view`) — every listing on the map (not just this seeder's own), for coordination and duplicate avoidance.
- **Orientation** (`/[handle]/start`) — now sourced from the editable content system (§6) rather than a hardcoded file, with the original content preserved as the fallback.

**Compensation model** (built out December 2026 — see §6 for the full build, including three real bugs found and fixed during testing):

- Attribution via durable referral link (30-day first-touch cookie) **or** listing-conversion (the contributor's email matches a listing this seeder placed, claimed or unclaimed) — listing-conversion wins when both agree on the same seeder; the two signals naming *different* seeders is a structural conflict, never auto-resolved.
- 25% of recurring revenue, confirmed only from real `invoice.paid` Stripe events, capped at 12 months. 15% of one-time gifts (including manually-recorded Bridge the Commons gifts of $500+).
- Refunds reduce compensation proportionately; full refund zeroes it; ambiguous refund matches are skipped and logged, never guessed.
- Manual in-person attribution (no referral link, no listing match) and manual payout recording, both admin-only.

### 2.4 Stewardship, contribution, and affiliate systems

- **Stewardship** (business owners claiming their own listing): claim flow, email verification (72-hour window, with a reverify path for expired links), domain-match instant activation or a grace-period promotion path, claim confirmation email, dispute tables (`stewardship_disputes`) exist in schema but the dispute *flow* (notifications, resolution, admin review) is not yet built — see §4.
- **Contribution (Founding Stewardship)**: see §2.1 — the Stripe-backed subscription/gift flow, fully wired end-to-end including webhook-driven seeder attribution.
- **Affiliate / Online Resources**: contributor-submitted and publicly-submitted resources, immediate-publish for trusted contributors, the `/resource/[slug]` redirect layer, category/practice tagging shared with the main taxonomy.

### 2.5 Automated communications and scheduled processes

Three Netlify scheduled functions, each with its own Supabase/Resend client (Netlify Functions run outside the Next.js build context):

| Function | Schedule | Purpose |
|---|---|---|
| `seeder-outreach.mts` | Daily, 6am Pacific | Finds listings due for outreach Email 2 (7 days after Email 1) or Email 3 (14 days after Email 2), and **queues** them into `email_queue` rather than sending directly. |
| `email-queue-worker.mts` | Hourly | Drains `email_queue`. Checks Resend's live `/usage` before sending, reserves headroom for transactional email, claims rows atomically (`pending` → `sending`) so overlapping runs can't double-send, retries failures up to a cap, and sends a debounced admin alert (`email_queue_alerts` table) if capacity is ever exhausted. Added October 2026 specifically to protect Resend's free-tier daily cap once outreach volume grew. |
| `synonym-digest.mts` | Monthly, 1st at 8am Pacific | Aggregates the prior month's `search_logs`, proposes new synonym-group candidates, emails Ren a Supabase Studio deep link to review them. |

Transactional email (magic links, Stripe receipts, steward verification, admin actions) is **never** queued — it sends immediately through the relevant API route, independent of the queue system above.

### 2.6 Moderation and community curation

- **Listing flags**: IP-hashed community flagging via a Postgres function (`flag_listing`), auto-hiding (`status` → `hidden`, removed from public view) at exactly **5** accumulated flags. **Fixed, deployed, and live-verified 2026-12-08** — now routed exclusively through the service-role-backed Next.js route (`app/api/listings/flag`), with direct anon RPC access revoked entirely. A Community Review admin tab exists to see and act on flagged/hidden listings (§4.1c).
- **Story flags**: parallel moderation table (`story_flags`) for Story of Place submissions. The fabricated-visitor-identity exploit found 2026-12-06 (direct RPC calls outside the trusted app, bypassing dedup) is **closed and live-verified 2026-12-08** — anon's direct `EXECUTE` on `flag_story` is revoked, confirmed by a real probe returning `42501`. Auto-hides at exactly **3** accumulated flags (a lower, confirmed-intentional-or-at-least-longstanding threshold than listings' 5), confirmed still correct post-deploy. Same Community Review tab covers it.
- **Dedup window**: "once per outstanding review cycle" (one flag per visitor per item, until an admin resolves that batch) rather than "once per calendar day" — closes the separate, confirmed multi-day manipulation gap without changing either threshold. **Live-verified 2026-12-08**, including the review-cycle reset: an admin resolving a batch of flags lets the same visitor flag again without being blocked as a stale duplicate, and the item doesn't immediately re-hide off the old count. See §4.1b/§6.9 for the full verification record.
- **Two-tiered opt-out** (`OPT_OUT_LAYERS.md`, §1.4): soft (seeder-channel-only block, unclaimed) versus hard (universal block, claimed-and-declared, publicly overridable with a reason).
- **Do-not-list duplicate detection**: normalized exact match on name + city (+ address agreement where both sides have one); checks both a listing's primary address and every linked multi-location row, now on both the preview check and the authoritative pre-geocode check in placement (hardened November 2026 so a rejected duplicate never spends a paid geocoding call).

### 2.7 Mobile and PWA functionality

- **Installable, not offline-capable.** `app/manifest.ts` defines a standard web-app manifest (icons, standalone display, `start_url: /map`) and `/install` walks a visitor through adding it to their home screen per-platform. There is **no service worker anywhere in this repository** — nothing is cached offline, nothing works without a live network connection. This is accurately described as "installable web app," not a true PWA in the offline-capable sense, and that distinction matters for anyone scoping future PWA work (§4).
- **Mobile map** is a genuinely distinct, hand-built experience from desktop (not a responsive reflow) — see §2.1. Multiple rounds of real-device fixes through November 2026 (viewport-unit mismatches, popup backdrop tap targets, scroll containment, marker-tap stability).
- The home-screen install affordance lives in the North Star nav dropdown with a quiet persistent glow, replacing an earlier timed tooltip approach (November 2026).

---

## 3. Current development status

**Implemented, deployed, and verified** (confirmed live in production via direct testing, not just code review):
- Core map, listing submission/edit/flag, Story of Place, Online Resources + affiliate redirect layer, Constellation (full rebuild), Founders/Stripe contribution flow (subscription + one-time), seeder magic-link auth and all seeder operating surfaces, outreach email cadence + queue worker, synonym digest, steward claim/verify/reverify flow, admin Seeders/Constellation/Affiliates/Community Review tabs, do-not-list two-tier opt-out, multi-location listings and duplicate detection, "Follow the Canary" homepage and campaign map entry, PWA install flow (installable-only, per §2.7), sitemap/robots, founder bio + structured data on About.
- **Conditional (changed-only) geocoding on edit**, for both the primary address and every secondary `listing_locations` row (commits `5751fd7`/`295b44b`, Dec 1 2026, confirmed still correctly wired as of this update's reconciliation pass — `app/lib/geocodePrimaryAddress.ts` and `app/lib/resolveLocationCoordinates.ts`, shared by both the seeder and steward save routes). An unchanged address/location is matched by content and its existing coordinates are reused; only a genuinely new or changed address triggers a paid geocode call. **This corrects an error in this guide's first edition** (2026-12-05), which had this listed as an open bug — that was a documentation mistake (the claim was carried forward from `FLIGHT-READINESS.md` §3 without re-checking current code, which had already been fixed the day before this guide was first written), not a code issue. See §4 for the (separate, now-completed) map-payload work this prompted.
- **December 2026 additions, all live-tested against disposable fixtures this week:** seeder compensation/attribution system (referral link + listing-conversion, conflict handling, recurring confirm/cap, refunds, manual attribution, manual payouts), Bridge-the-Commons receipt recording, referral QR/share panel, editable welcome-email/orientation content system with versioning and atomic publish, and the session-persistence/sign-out refinements. See §6 for the full detail and the three real bugs caught and fixed during this work.
- **State-scoped `/api/listings`** (2026-12-05) — see §4.2 and §6.4 for the measured payload reduction and what was verified.
- **Community flagging repair + grants hardening** (2026-12-08) — both `20261208_community_flagging_server_side_repair.sql` and `20261205_revoke_anon_authenticated_grants_audit.sql` applied to production; anonymous listing/story flagging, duplicate prevention, auto-hide thresholds, and the Community Review tab's moderation actions all live-verified against disposable fixtures. See §4.1b/§6.9 for the full verification record.

**Implemented but not fully verified in production** (code is real and reviewed, but the specific live path hasn't been exercised with real data):
- Email-queue worker's capacity-exhaustion alert path (debounce logic reviewed, never actually triggered by real exhaustion as far as this audit found).
- Stewardship dispute tables exist but no dispute has ever been filed through a complete flow, because the flow itself isn't built (see Partially implemented, below).
- ~~Listing flag auto-hide threshold~~ — **fully verified 2026-12-06, by direct testing against disposable fixtures.** The function's own logic (dedup, threshold, hide) is completely correct; see §3 "Known bugs" and §4.1a for the one real bug this surfaced instead.

**Partially implemented:**
- **Stewardship disputes** — schema exists (`stewardship_disputes`), no notification/resolution/admin-review flow built.
- **Mailing address capture** — collection and storage are fully wired (June 2026), but no process was found in this audit for actually *fulfilling* the physical-mail promise (printing/sending "Notes from the Field" or the welcome letter) — that appears to remain a manual, off-platform process. Worth Ren confirming this is intentional rather than a gap.

**Planned but not started:**
- The $12/month post-year-one step-down subscription mechanic — the Stripe Price object exists; no Subscription Schedule or equivalent wired; **no live display copy currently promises this** (removed Aug 9, 2026 — see §1.4). Lower urgency than this guide's first edition implied, since there is no current customer-facing promise to reconcile against.
- Bridge the Commons follow-up automation (24-hour stale-inquiry reminder, donor auto-response with transfer instructions).
- Stewardship Step 7 (full dispute flow).
- Seeder relational entry-arc design work (how someone arriving via a seeder's link experiences onboarding pacing) — named as an open design question, not a build task yet.

**Deferred or superseded:**
- The May 2026 "Email 1/2/3 Strategic Rewrite" direction in `GROWTH_LIST.md` was **superseded** by the November 2026 "simplify the three-email sequence" work, which went the opposite direction (minimal copy, existing links only, no new CTAs). The strategic-rewrite entry in `GROWTH_LIST.md` should be read as historical, not actionable.
- Several `LOOSE_ENDS.md` items are now resolved and should be treated as closed rather than open (see §4 for the ones still genuinely open): the multi-location edit checkbox, multi-location re-geocode-on-save, QR code per seeder, and founder mailing-address capture. The $12 Stripe *price object* exists but the *mechanic* is still open, and — as of this correction — so is the display copy that once promised it (removed Aug 2026, not restored).

**Known bugs and technical debt:**
- ~~Multi-location edits unconditionally re-geocode on every save~~ — **corrected 2026-12-05: this was already fixed Dec 1, 2026, before this guide's first edition; the first edition's claim otherwise was a documentation error.** See §3's "Implemented, deployed, and verified" list.
- ~~`/api/listings` has no pagination or region-scoping~~ — **done 2026-12-05.** See §4.2/§6.4.
- ~~Anonymous listing-flagging is broken in production~~ — **fixed, deployed, and live-verified 2026-12-08.** `supabase/migrations/20261208_community_flagging_server_side_repair.sql` applied; both Next.js flag routes now use the service-role client; `anon`/`authenticated` EXECUTE revoked on `flag_listing`/`flag_story` and confirmed via a real probe (`42501`); dedup confirmed working on "once per outstanding review cycle" semantics, including the review-cycle reset after an admin resolves a batch. See §4.1b and §6.9 for the full verification record.
- Taxonomy (categories/practices) duplicated across four files rather than centralized — intentional-for-now, per §1.4.
- County search under-matches on multi-word and partial terms — a real, user-observed gap, not yet fixed (§4).
- ~~No admin surface exists to review hidden listings or stories~~ — **built 2026-12-07, actions live-verified 2026-12-08.** The Community Review tab (`app/[handle]/admin/CommunityReviewAdmin.tsx`) is deployed; its restore/dismiss/retain-hidden actions (backed by `admin_resolve_listing_flags`/`admin_resolve_story_flags`) were directly tested against disposable fixtures and confirmed correct — see §4.1c/§6.9.
- ~~The Supabase Data API explicit-grants deadline (Oct 30, 2026)~~ — **fully investigated 2026-12-05, not a live risk.** See §4.1a: every table remains reachable via the Data API; RLS (not grants) is doing the real protective work everywhere tested.

---

## 4. Outstanding work

Organized by category. For each item: purpose, dependencies, rough effort, risk, and whether it's autonomously completable (meaning: no production schema change requiring Ren's hand, and no open product/business decision needed first).

### 4.1 Critical security or reliability

| Item | Purpose | Dependencies | Effort | Risk | Autonomous? |
|---|---|---|---|---|---|
| ~~Apply the consolidated community-flagging repair~~ | **Applied and live-verified 2026-12-08 — see §4.1b/§6.9.** `supabase/migrations/20261208_community_flagging_server_side_repair.sql` applied; paired app code deployed via Netlify (confirmed live by probing the new, previously-404 `/api/admin/community-review` route and getting the expected `401`). 16/16 live checks passed against disposable fixtures: direct anon RPC closure, duplicate prevention, auto-hide thresholds (5/3), and the review-cycle reset after admin resolution. | — | — | — | — |
| ~~Apply the reviewed general grants-hardening migration~~ | **Applied 2026-12-08.** `supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql` applied — all 31 tables plus `listings` now carry the fully-confirmed, explicit 7-privilege revocation (§4.1a/§4.1b). | — | — | — | — |
| ~~Verify listing flag auto-hide threshold~~ | **Fully verified 2026-12-06.** Confirmed by direct testing against disposable fixtures: listings hide at exactly 5 accumulated flags, stories hide at exactly 3 (a real, confirmed difference between the two, not an inconsistency to fix). See §2.6 and §4.1a for the full detail. (The per-day dedup window this originally verified was itself superseded 2026-12-07 — see §4.1b — but the thresholds themselves are unchanged.) | — | — | — | — |
| ~~Multi-location unconditional re-geocode-on-save~~ | **Removed 2026-12-05 — already fixed.** This guide's first edition listed this as open; it was already corrected Dec 1, 2026 (`5751fd7`/`295b44b`), the day before that edition was written. No remaining work. | — | — | — | — |
| **Public listing-field privacy cleanup** | `/api/listings` shipped `outreach_notes`, `bounce_info`, `manual_outreach_at` (pure internal/seeder-operational fields) to every public caller, and shipped the raw `steward_email` regardless of the `no_public_email` flag — that flag was only ever enforced (if at all) by frontend rendering, never by the server. Full finding and fix: `docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md` §3.1. **Implemented and locally verified 2026-12-08 (18/18 checks) — not yet deployed.** A real dependency was found and fixed along the way: the public `/edit/[id]` page read these same fields from the now-trimmed public response to pre-fill its form, including for an authenticated seeder editing their own listing — fixed by extending `/api/seeder/check-edit` to carry the privileged fields for that one authenticated case. | None — pure application code, no schema change | Small | Low | **Partially** — code and local verification are done; the deploy itself is explicitly Ren's call |
| **Lights-counter shared caching** | `/api/listings/count` sent `Cache-Control: no-store`, so every open tab polled Supabase independently every 60 seconds with zero sharing. Changed to the same shared-cache header already proven on `/api/listings`. Full finding: `docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md` §3.2. **Implemented and locally verified 2026-12-08 — not yet deployed.** | None | Small | Low | **Partially** — same as above |

#### 4.1a Supabase grants/RLS audit and flagging repair — full findings (2026-12-05 to 2026-12-06)

Conducted as a read-only audit: every finding below was verified by direct, careful probing against the live database (distinguishing a real permission denial from a validation error, and testing against real rows, not just non-matching ids, to avoid a false "blocked" reading) — not inferred from migration files alone. No production permission, policy, or table was changed while producing this, across any pass of this investigation.

**What's actually true today:**
- **34 of the 38 live tables carry broad `anon`/`authenticated` INSERT/UPDATE/DELETE grants at the Postgres permission layer.** This is Supabase's default table-creation privilege behavior when a migration doesn't explicitly `REVOKE` it — most of this project's tables predate that practice (only the four tables built this past week — `seeder_content_versions`, `seeder_payouts`, `seeder_referral_confirmed_invoices`, `stripe_webhook_events` — already have an explicit `REVOKE ALL`).
- **Row Level Security is doing all of the real protection, and it's working.** Confirmed empirically across 11 tables spanning the most sensitive data in the system (`seeders`, `founders`, `stewards`, `bridge_inquiries`, `seeder_login_tokens`, `stewardship_claims`, `seeder_referrals`, `listings`, `email_queue`, `search_logs`, `listing_flags`): a real row was selected, an anonymous-key write was attempted against that *exact, real* id (never a fake id, which would give a false-positive "blocked" reading even with zero actual protection), and every single one correctly returned zero rows affected (or, for `listing_flags`, a direct RLS rejection — see the bug note below).
- **The broad grants are a single point of failure, not a live breach.** Because RLS is the only thing stopping a write today, if RLS were ever accidentally disabled on any of these tables — or a future migration added a policy that's more permissive than intended — there would be no grant-layer backstop at all. Right now there are two independent walls on the four newest tables and effectively one wall on the other 34.
- **The Oct 30, 2026 Data API deadline (`LOOSE_ENDS.md`) is not a live risk.** Every table remains reachable via the Data API today (confirmed by querying all 38 directly) — that platform change only affects whether a *brand-new* table gets Data-API exposure by default going forward; it doesn't retroactively close anything already working.
- **No views exist in this schema.** The Data API exposes exactly 38 objects and all 38 are real tables (confirmed: definitions count equals the non-RPC path count, one-to-one) — there's no view layer offering a second, differently-permissioned path into any of this data.
- **Exactly 6 RPC functions are exposed, and all 6 are now accounted for:**
  - `publish_seeder_content`, `record_bridge_gift_received`, `record_manual_attribution_recurring` — confirmed `anon` gets `42501: permission denied for function` on all three; cannot even begin executing them. Already fully locked down from when they were built.
  - `generate_affiliate_slug` — confirmed to be a pure, side-effect-free string transform (takes a name, returns a slug; touches no table). Irrelevant to any table grant.
  - `flag_listing` and `flag_story` — see the two findings immediately below; these needed real investigation, not just a grant check.
- **No client-side code anywhere in this codebase constructs a Supabase client directly** (confirmed by a full repository search of every `.tsx` file) — the browser never talks to Supabase except through this app's own Next.js API routes. Combined with the RPC findings above, this means "every legitimate anon/authenticated access path" is now fully and concretely enumerated, not an open question: it is `listings` (SELECT + INSERT, via `app/api/listings/route.ts`), plus whatever `flag_listing`/`flag_story` turn out to need (below).
- **`listings` is the one table with a genuine, load-bearing reason to keep its anon grants**, found by reading every API route in the codebase that touches the anon-keyed client (not assumed from a table's public-facing *purpose*): the public `/submit` form's `POST /api/listings` route performs its insert with the anon key directly, relying on RLS alone to keep that path safe, which it does. Every *other* public-facing form in this app (stories, affiliate resources, constellation submissions, unmet-needs search logging, the legacy founders form, listing edits) already routes its actual write through the service-role key server-side despite the form itself being public. `listings` itself only needs SELECT and INSERT preserved; no code path anywhere updates or deletes a listing with the anon key, so UPDATE/DELETE can be revoked even there.
- **`listing_flags`: root-caused and repaired 2026-12-06, still excluded from the general grants migration until the repair is applied.** The full diagnosis (traced from the public "Flag this listing" UI through the API route to the function itself, verified against disposable fixtures via the service-role key, which bypasses RLS and so reveals the function's *true* logic independent of the anon-specific bug):
  - **The function's own logic is completely correct.** Calling it repeatedly with the same `(listing_id, ip_hash, day)` correctly returns `{"status":"duplicate", ...}` and does not insert a second row or increment the count — a single visitor cannot inflate the count by repeat-clicking within one day. A *different* day from the same visitor does count as a new, legitimate signal (by design — this is the actual boundary of the protection, not a flaw: perfect protection against persistent same-visitor flagging would require stronger identity than anonymous flagging can offer, and building that would mean the login requirement this repair was explicitly asked not to introduce). Ramping up distinct `ip_hash` values confirmed the auto-hide threshold is **exactly 5** — `flag_count` 4→5 is precisely when `listings.status` flips from `active` to `hidden`, matching what the existing client code (`app/components/MapClient.tsx`) already expects and handles (it computes `count >= 5` client-side from the function's own returned count, correctly, no change needed there).
  - **The one actual defect**: calling `flag_listing` as `anon` against a **real, active, existing** listing id fails with `42501: new row violates row-level security policy for table "listing_flags"`. Reproduced against a real row, not an artifact of a fake id. The function runs with the *caller's* privileges (plain, not `SECURITY DEFINER`), so when the real-world caller is unprivileged `anon`, its internal `INSERT` hits the table's RLS policy. Confirmed this is a one-function inconsistency, not an inherent limitation, by testing the structurally identical sibling function `flag_story` the same way — see below.
  - **The fix**: `supabase/migrations/20261206_flag_listing_security_definer_fix.sql` — a single, dynamically-resolved `ALTER FUNCTION ... SECURITY DEFINER SET search_path = public` (the `search_path` pin is standard, necessary hardening for any `SECURITY DEFINER` function, closing a well-known class of privilege-escalation risk where a caller manipulates name resolution inside the function). Requires and changes zero grants — `EXECUTE` on `flag_listing` for `anon` already exists today (that's how the RLS error was reachable at all) and is untouched. The migration resolves the function's real signature from the live catalog rather than a hardcoded guess, and aborts harmlessly if it ever finds anything other than exactly one match. Comes with a rollback (`supabase/rollbacks/20261206_...ROLLBACK.sql`) that reverts to `SECURITY INVOKER`, its original state.
  - **Does not expand what `anon` can do anywhere else.** `listing_flags` itself is untouched — still exactly as locked down as before, reachable only through this one function, same as the design always intended. There is no new direct-table access path, and no change to what gets written beyond what the function already validates.
  - `listing_flags` stays excluded from the main grants migration until this repair is applied and verified; once it is, `supabase/migrations/20261207_revoke_listing_flags_grant_after_repair.sql` (+ matching rollback) removes its now-genuinely-unnecessary direct anon table grant, sequenced into its own file specifically so it can't be run before the repair by mistake.
- **`story_flags`: resolved 2026-12-06, included in the main migration.** Calling `flag_story` as `anon` against a **real, active, existing** story (created specifically to test this, since the table was empty during the first audit pass — the FK-violation result reported initially only meant no real story existed yet, not that anything was broken) succeeds end-to-end: a real row lands in `story_flags`, and the same dedup/threshold pattern holds — repeat same-day flags from one visitor are correctly deduped, and the story's own auto-hide threshold is **exactly 3** (lower than listings' 5 — a real, confirmed difference between the two features, not an inconsistency to fix). This is a stronger, more direct result than the `pg_proc.prosecdef` catalog check originally proposed — it demonstrates the real-world path anon actually uses works correctly today. Since no anon-keyed client code anywhere in this codebase touches `story_flags` directly (confirmed by the same full-codebase search noted above), revoking anon's direct table grant here has no effect on anything that currently works.
- **No admin surface exists to review or restore hidden listings or stories**, confirmed while verifying the above — once something crosses its flag threshold, it's correctly excluded from public view (the main `/api/listings` GET already filters to `status = 'active'`), but nothing in the app surfaces it to Ren afterward; the only recourse today is a direct Supabase Studio query. Not fixed or built tonight — flagged as a separate outstanding item (§4.3), with a concrete proposal at §4.1c, since building a review UI is new feature work, not a repair.
- **Confirmed by direct testing, not theory: a real anonymous caller can fabricate the `ip_hash` dedup relies on, completely bypassing it.** `p_ip_hash` is a plain input parameter both functions trust at face value — it's computed server-side by the intended Next.js route (`getClientIp` + a hash), but nothing stops a caller from skipping that route and calling Supabase's public `/rpc/flag_story` (or, once repaired, `/rpc/flag_listing`) endpoint directly with a freshly fabricated value every time, using nothing but the public anon key already embedded in any browser bundle. Tested directly: five calls to `flag_story` against one real test story, five different fabricated hashes, no special access beyond the anon key — the story was auto-hidden after the third call. A control call confirmed the dedup logic itself is implemented correctly (the same hash, reused, is correctly caught as a duplicate) — the gap is structural: nothing requires the hash to correspond to anything real. **This is pre-existing and already live for `story_flags` today** (confirmed, not theoretical) — the `flag_listing` repair brings it to the same level, not below some higher bar its sibling was meeting. See §4.1 for the manipulation-resistance assessment and §4.1c for how pairing this with fast admin review mitigates it without touching the mechanism itself.
- **Input validation is minimal, confirmed by direct testing.** `flag_listing` accepts `p_day` values decades in the past or future, an empty `p_reason`, and a 100,000-character `p_details` stored in full with no length cap — the only real validation found is the database foreign key on `listing_id` (correctly rejects a nonexistent listing). Low severity on its own; the practical implication is for any future admin UI that renders stored flag text: it must render `reason`/`details` as plain text only (React/JSX does this by default as long as nothing uses `dangerouslySetInnerHTML` or equivalent) — see the Community Review proposal at §4.1c, which calls this out explicitly.
- **The migration and rollback use an explicit privilege list (`SELECT, INSERT, UPDATE, DELETE`), not the `ALL` keyword — a deliberate precision correction.** Supabase's REST API (the only way this audit can observe grants) only ever exercises those four privilege types; `information_schema` and `pg_catalog` are not exposed to it, so this audit has no way to see whether `TRUNCATE`/`REFERENCES`/`TRIGGER` were ever granted to `anon`/`authenticated` on any table. Using the same explicit, named list in both the forward migration and its rollback — instead of the broader `ALL` in either direction — means the rollback is a provably exact mirror: it can never hand back more than the forward migration took away, regardless of what this audit couldn't see.

#### 4.1b APPLIED AND LIVE-VERIFIED 2026-12-08 — approach revised; manipulation findings resolved, not just assessed

The SECURITY DEFINER repair above was never applied, and has been **superseded**, not implemented. The reason: making `flag_listing` SECURITY DEFINER would only have brought it up to `flag_story`'s own existing level of protection — and `flag_story`'s "working" path has its own real hole, found during this same investigation: nothing stops a caller from skipping the trusted Next.js route entirely and calling the public RPC directly (the public anon key is embedded in any browser bundle) with a freshly fabricated `ip_hash`. Confirmed directly: five calls to `flag_story` against one disposable test story, five different fabricated hashes, no special access — auto-hidden after the third call. Ren's instruction, on seeing this: don't ship the listing repair in a form that imports the story-flagging vulnerability — fix the structural problem for both.

**Both manipulation vectors (the fabricated-hash exploit, and the separate same-visitor-five-different-days gap this guide had previously only assessed and left unfixed) are now resolved by the revised repair below, not merely mitigated:**

1. **EXECUTE on `flag_listing`/`flag_story` is revoked from `anon`/`authenticated` entirely.** The Next.js routes (`app/api/listings/flag`, `app/api/stories/flag`) now call both functions using the service-role client (`supabaseAdmin`) instead of the anon-keyed client — this alone fixes the *original* RLS-rejection bug with no `SECURITY DEFINER` needed at all (service_role bypasses RLS by Supabase platform design, the same way every other admin-side table write in this codebase already works). Once EXECUTE is revoked, there is no longer *any* direct-RPC path for a caller to reach either function — the fabricated-hash exploit's actual mechanism (reaching the function at all, bypassing the server's own trustworthy identification) is closed, not just made harder.
2. **Visitor identification no longer trusts a client-supplied value, and now also uses the right platform header.** The hash was already computed server-side before this change, but from `x-forwarded-for` — spoofable by the client unless a proxy is known to strip and reset it, which wasn't verified. This project is Netlify-hosted (`netlify.toml`); Netlify sets `x-nf-client-connection-ip` per-connection and a client cannot set or override it. `app/lib/rateLimit.ts`'s shared `getClientIp` now prefers that header, falling back to `x-forwarded-for`/`x-real-ip` only for local dev (`netlify dev` doesn't set the Netlify header). This also quietly improves the trust basis for every other endpoint already sharing this helper (`geocode-preview`, `seeder/login-request`-style IP checks, `affiliates`, `steward/claim`), not just the two flagging routes.
3. **Dedup is now "once per outstanding review cycle," not "once per calendar day."** A new nullable `reviewed_at` column on both flag tables replaces the day-based window: a given visitor can contribute at most one flag toward an item's count, ever, until an admin resolves that batch (restore, dismiss, or retain-hidden — §4.1c), which starts a new cycle. This closes the multi-day vector completely — a real auto-hide now requires 5 (or 3) *different* visitors within one cycle, not one patient one across several days — while leaving the thresholds themselves (5 listings / 3 stories) unchanged, per Ren's explicit instruction.
4. **Reasonable input validation and rate limiting added**, using existing infrastructure: both routes now validate `reason` against the real, already-live option lists (listings' six options, stories' four — kept as route-local constants with a comment pointing at the client-side source of truth so they can't silently drift), cap `details` at 500 characters, and reuse `app/lib/rateLimit.ts`'s existing `createRateLimiter` (10 submissions/hour per visitor, same in-memory, human-scale deterrent already used elsewhere in this codebase — not a new piece of infrastructure).

**What this required replacing, and the one honesty caveat:** both function bodies had to be replaced outright (new dedup key, dropped `p_day` parameter) — and neither was ever read from the real catalog source, only behaviorally tested, across this entire investigation. The consolidated migration (`supabase/migrations/20261208_community_flagging_server_side_repair.sql`, replacing the now-deleted, never-applied `20261206`/`20261207` files) is built from the confirmed behavioral contract (dedup, threshold, auto-hide, and the exact response shape `app/components/MapClient.tsx`/`app/stories/StoriesPageClient.tsx` read) — not from the real source, which this audit still doesn't have. **Before applying it, run Query 0 in the diagnostics file below and save the output** — the paired rollback needs it to restore the true original bodies if it's ever needed, and can't fake that. This is the same rollback-exactness discipline as §4.1a's grants work, applied honestly to a case where it's genuinely harder to satisfy.

**All migrations and rollbacks, current as of this revision, in the order they'd be applied:**

0. `supabase/diagnostics/20261206_flagging_and_grants_verification_queries.sql` — read-only, run this first, in full (now Query 0 through 6). Query 1/2/3 are the original grants/ownership/RLS-policy checks; Query 5/6 (new) cover a unique-constraint and exact-ACL finding from the reconciliation below.
1. `supabase/migrations/20261208_community_flagging_server_side_repair.sql` — the full flagging repair: new function bodies (service-role-only, review-cycle dedup), the two new admin moderation functions backing §4.1c, EXECUTE revocation, and the `listing_flags`/`story_flags` table-grant revocation (now unconditional, no longer gated on a separate follow-up). Paired with the app code changes in `app/api/listings/flag/route.ts`, `app/api/stories/flag/route.ts`, and `app/lib/rateLimit.ts` — **apply the migration and deploy the code change together**; the code already assumes the new function signatures (no `p_day` parameter) and will fail against the *old*, unreplaced functions. Rollback: `supabase/rollbacks/20261208_community_flagging_server_side_repair_ROLLBACK.sql` — **reconciled 2026-12-07 against Query 0's real captured output**, so the function-body restoration is now genuinely exact (pasted verbatim from the catalog), not a placeholder; see §4.1b's addendum below for what changed and the one remaining imprecision (exact EXECUTE ACL, pending Query 6).
2. `supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql` — the general hardening (34 other tables), independent of the flagging repair, unaffected by this revision beyond no longer carrying `listing_flags`/`story_flags` (moved into #1 above, to keep the function-body change and its table-grant consequence in one atomic file). Rollback: `supabase/rollbacks/20261205_revoke_anon_authenticated_grants_audit_ROLLBACK.sql`.

The two SQL files above can be applied in either order relative to each other (they touch disjoint tables/functions) — but #1's app-code pairing means the Next.js deploy and the #1 migration should land together.

**Addendum, 2026-12-07 — reconciled against the real catalog (Query 0/1 results):** three things this audit didn't know until Ren ran the diagnostics and sent back real CSVs, each now handled in the migration rather than assumed away:
- **`flag_listing` existed as two separate overloads**, not one — a dead 4-argument draft (no `p_day`, a different `{success, hidden}` response shape, relying on a database-level unique constraint for dedup) alongside the live 5-argument version every real request actually reaches. The migration now `DROP`s both explicitly and creates exactly one replacement, rather than leaving the dead one behind as confusing, unreachable (but still potentially EXECUTE-granted) code.
- **`flag_story` was already `SECURITY DEFINER` with `search_path` already pinned to `public`** — confirmed, not assumed; nothing further was needed there. Its new version drops `SECURITY DEFINER` as a simplification (once EXECUTE is revoked from anon/authenticated, only `service_role` — which already bypasses RLS regardless — can call it, so the elevated mode does no further protective work) rather than as a fix.
- **`flag_story`'s real body revealed a `UNIQUE` constraint on `story_flags`** (it catches `unique_violation`) this audit hasn't seen the exact definition of. Rather than block the migration on that one missing fact, both new function bodies wrap their `INSERT` in the same defensive pattern the real `flag_story` already used — a caught `unique_violation` is treated as a duplicate, never an error. Query 5 (new, in the diagnostics file) finds the real constraint name for a clean follow-up `DROP CONSTRAINT`; not required before applying this migration.
- Query 2/3/4 (grants, RLS policy text, column list) were requested but never returned — Query 4 turned out to be unnecessary (resolved by deduction: both real `INSERT` statements, which succeed in production today, populate only `listing_id/story_id, ip_hash, day, reason, details`, proving no other column on either table can be `NOT NULL` without a default). Query 2/3 remain relevant to the separate `20261205` migration, not this one.

**Second addendum, 2026-12-07 — Query 2 and Query 4 returned (found in Downloads under lowercase `query-2.csv`/`query-4.csv`):**
- **Every table in this database — not just the flag tables — grants `anon`/`authenticated` all SEVEN of `SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER`**, confirmed directly against the catalog, not just the four privileges this audit's REST-API-only methodology could originally see. **`TRUNCATE` specifically is not subject to Row Level Security at all** (RLS only gates `SELECT`/`INSERT`/`UPDATE`/`DELETE`) — meaning it was the one privilege on this list RLS was never backstopping, a real latent gap rather than pure defense-in-depth (not currently reachable through this app's actual attack surface — PostgREST exposes no `TRUNCATE` operation, and no RPC function here issues one — but worth closing properly). Both `20261208` and `20261205` (and their rollbacks) now revoke/restore the full seven, explicitly named, in every table they touch — closing this everywhere at once rather than leaving `20261205` on its original four-privilege list while only the flag tables got the complete treatment.
- **Query 4 confirmed the column assumptions already baked into the new function bodies were correct**: `day date NOT NULL` (no default), `reason text NOT NULL`, `details text` nullable, `created_at timestamptz DEFAULT now()` on both tables — independent proof, not a correction.
- **The file saved as "query-3.csv" turned out to be byte-identical to `query-2.csv`** (confirmed by checksum) — Query 2's result was evidently saved twice rather than Query 3's own RLS-policy output. Not blocking (Query 3 is optional/informational) but flagged rather than silently assumed received.
- **Only Query 5 and Query 6 remain open** in this entire audit — the real unique-constraint name on `listing_flags`/`story_flags` (for a clean follow-up `DROP CONSTRAINT`) and the exact EXECUTE ACL per function (for the rollback's one remaining stated imprecision). Neither blocks applying `20261208` as written — both SQL blocks are in the diagnostics file, ready to run.

**Third addendum, 2026-12-07 — Query 5 and Query 6 returned; Query 3 confirmed empty. Nothing remains open:**
- **Query 3 ran successfully with zero rows** — meaning `listing_flags`/`story_flags` have Row Level Security *enabled* but **no policies defined at all**. This is consistent with (not a contradiction of) the original root-cause finding: with RLS enabled and zero permissive policies, Postgres denies everything by default — the `42501` error `flag_listing` hit was never a named restrictive policy rejecting anon, it was the simpler, stronger case of nothing permitting it at all.
- **Query 5 found the real unique constraints**, and one is a genuine surprise: `listing_flags_listing_id_ip_hash_day_key` UNIQUE(`listing_id, ip_hash, day`) matches the day-scoped dedup §4.1b describes — but `story_flags_story_ip_unique` is UNIQUE(`story_id, ip_hash`) with **no day component at all**. Stories were never actually exposed to the multi-day manipulation vector — a given visitor could only ever flag a given story once, period — only to the separate fabricated-hash vector. Both stale constraints are now dropped in `20261208` and replaced with a **partial unique index** scoped to the new semantics (`UNIQUE (item_id, ip_hash) WHERE reviewed_at IS NULL`) — this isn't just cleanup, it closes a real concurrency bug the application-level dedup check alone couldn't (two simultaneous flags from one visitor, both passing the `SELECT EXISTS` check before either commits, would otherwise double-count).
- **Query 6 found the real EXECUTE ACL**: all three original functions grant EXECUTE to `PUBLIC` — the Postgres default on function creation, never narrowed — not a hand-picked `anon, authenticated` grant. The rollback now restores `PUBLIC`, the exact original state, not an approximation.
- **No follow-up migration is outstanding.** Every item this audit ever flagged as open has been resolved directly in `20261208_community_flagging_server_side_repair.sql` and its paired rollback — both fully reconciled against Query 0 through 6.

#### 4.1c Community Review admin tab — BUILT (2026-12-07), ACTIONS LIVE-VERIFIED (2026-12-08)

Built, not just proposed — a new "Community Review" tab alongside Seeders/Constellation/Affiliates/Compensation in `app/[handle]/admin/AdminClient.tsx`, backed by `app/[handle]/admin/CommunityReviewAdmin.tsx` and `app/api/admin/community-review/route.ts` (three-gate admin auth, matching every other `/api/admin/*` route).

**What it shows, per item (listings and stories, each section):** title, a status pill (hidden items marked prominently, in red, ahead of flagged-but-active ones), outstanding flag count against its threshold ("3 of 5" / "2 of 3"), a breakdown of outstanding flags by reason (the real, already-live option lists — unchanged, not unified, since the UI already offers them separately), and an expandable full moderation history (every flag ever recorded for the item, reviewed or not, with who reviewed it and when) — the flag rows themselves are the history, nothing separate to maintain. All flag text (`reason`/`details`) renders as plain JSX text, never `dangerouslySetInnerHTML` — consistent with §4.1a's input-validation finding that none of it is sanitized on the way in.

**Actions, calling the new `admin_resolve_listing_flags`/`admin_resolve_story_flags` database functions (one transaction each):**
- **Restore** (hidden items only) — flags reviewed, `flag_count` reset to 0, `status` → `active`.
- **Retain hidden** (hidden items only) — flags reviewed, `flag_count` reset to 0, `status` stays `hidden` — for when the admin agrees the hide was correct and doesn't want the same batch of flags resurfacing every time the tab loads.
- **Dismiss flags** (active-but-flagged items) — flags reviewed, `flag_count` reset to 0, `status` unchanged — for flags judged unfounded before the item ever got hidden.

**How restoration interacts with accumulated flags, so a restored item isn't immediately re-hidden** — the question this was explicitly asked to answer: each action runs inside one database function call (one transaction), which first marks every currently-outstanding flag for that item as reviewed, then resets the counter — so the very next page load (or the very next new flag) starts from zero, against only genuinely new flags. A concurrent new flag arriving mid-resolution either commits fully first (and gets swept into the batch being resolved) or blocks on the same row lock until the resolution commits (and becomes the first flag of the new cycle right after) — Postgres's own row-level locking, not custom code, is what keeps this safe under concurrency. One acknowledged, benign residual race is documented in the migration's own comments (a flag whose insert lands in the narrow window between the function's two statements can occasionally end up uncounted-but-still-recorded rather than swept in) — never causes an incorrect re-hide, only an occasional harmless undercount that surfaces again at the next review.

**Status: migration applied, all three actions live-verified 2026-12-08** — restore, retain-hidden, and dismiss were each exercised directly against disposable fixtures (via the same `admin_resolve_listing_flags`/`admin_resolve_story_flags` functions the tab calls) and confirmed: flag rows marked reviewed with the correct reviewer, `flag_count` reset to exactly 0, `status` set correctly per outcome, and history rows preserved rather than deleted. See §6.9 for the full record. The tab's own browser UI (buttons, visual layout) was not click-tested in this pass — no admin session was available to this process — so a visual pass by Ren is still worth doing, though the underlying mechanism it calls is now confirmed correct.

### 4.2 Performance and scalability

| Item | Purpose | Dependencies | Effort | Risk | Autonomous? |
|---|---|---|---|---|---|
| ~~`/api/listings` region-scoping~~ | **Done 2026-12-05.** `/api/listings` now accepts an optional `?state=` param; the map client resolves the active state (from the URL, a remembered region, or a direct region change) and fetches only that state, accumulating a session-level cache per state visited rather than re-fetching. Every call site that can introduce a new region (URL/deep-link resolution, the state dropdown, the "Home" button, a pin re-anchor) was traced and wired. Measured against real production data: unscoped payload 565,532 bytes raw / 119,348 bytes gzip (608 listings); Washington-scoped 78,270/16,303 (86% smaller); California-scoped 15,032/4,234 (97% smaller); Oregon-scoped 472,232/99,787 (17% smaller — expected, since Oregon alone is 511 of the 608 listings today, and the saving grows as seeding spreads to more states). Search, county/state navigation, deep links, pin selection, and multi-location data were all verified to still work correctly — see §6. | — | — | — | — |
| **Indexes on `search_logs` (`created_at`, `search_term`)** | Named in `GROWTH_LIST.md` as needed "before monthly aggregation slows down" — the monthly synonym digest aggregates this table. | One migration | Small | Low | **No** — requires a migration Ren must run (the index itself is trivial to write) |

### 4.3 Operational efficiency

| Item | Purpose | Dependencies | Effort | Risk | Autonomous? |
|---|---|---|---|---|---|
| **Reverify rate-limit softening** | Explicitly flagged in code (`app/api/steward/reverify/route.ts`) — a steward who misses the resend email is currently locked out for the full 72-hour window; intent was always to soften to one re-issue per hour. | None | Small | Low | **Yes, fully autonomous** |
| **Admin tool for steward-email backfills** | The pattern (query by city/state + `outreach_status='not_started'`, send Email 1, update status) has been done twice via one-off scripts. A small dashboard tool would replace "write a new script each time." | None | Medium | Low | **Yes, fully autonomous** |
| **Audit trail for seeder edits** | No record currently exists of who edited a placed listing or when. Matters once seeder activity scales beyond Ren and Lucia. | One migration (two new columns, or a small audit table) | Medium | Low | **No** — needs a migration |
| ~~Admin surface to review hidden listings/stories~~ | **Built 2026-12-07** — the Community Review tab (§4.1c): flagged/hidden listings and stories, outstanding flag counts and reasons, full moderation history, restore/dismiss/retain-hidden actions. Deployable now; actions depend on the pending flagging migration (§4.1/§4.1b). | — | — | — | — |

### 4.4 User experience

| Item | Purpose | Dependencies | Effort | Risk | Autonomous? |
|---|---|---|---|---|---|
| **County search match-quality** | Real, production-observed gap: "thrift" and "thrift clothing" searches under-match. Needs review of synonym coverage, partial/multi-word matching, and possibly category-aware matching — not the pin-rendering issue (already fixed), the matching logic itself. | None for a first pass; may surface synonym-coverage gaps that need Ren's judgment on new groups | Medium-large (deliberately deferred as its own focused session in `LOOSE_ENDS.md`) | Low-medium (touches a user-facing, frequently-used path) | **Mostly** — the matching-logic work is autonomous; new synonym groups are a judgment call for Ren |
| **Accented-character / Unicode normalization in matching** | Business names with accented characters (e.g. "Dobrá Tea") may fail to match against unaccented search/do-not-list queries. | None | Small-medium | Low | **Yes, fully autonomous** |
| **Category badge styling consistency** | Minor visual inconsistency across map popups vs. card-based displays, deliberately deferred as polish, not a blocker. | None | Small | Low | **Yes, fully autonomous** |

### 4.5 Future functionality

| Item | Purpose | Dependencies | Effort | Risk | Autonomous? |
|---|---|---|---|---|---|
| **$12/month step-down subscription mechanic** | The $12 Stripe Price object exists; the actual two-phase Subscription Schedule is not wired. **Correction (2026-12-05):** no live customer-facing copy currently promises this — the display line was removed Aug 9, 2026 and never restored, so this is an unfinished mechanic sitting idle, not a live say/do mismatch. Lower urgency than previously stated. | A product decision: restore the display copy and build the mechanic together, or leave both shelved for now | Medium | Medium (touches live billing if built; needs careful testing with real Stripe test-mode subscriptions, not fabricated webhook events — see §6 for why fabricated events have limits here) | **No** — needs Ren's decision on whether to revive this at all before any build |
| **Bridge the Commons follow-up automation** | Inquiry form has existed since July 2026 with no automated follow-up: a 24-hour stale-inquiry reminder and a donor auto-response with transfer/ACH instructions were both scoped but never built. | A decision on where ACH/transfer instructions live (must be a Supabase row or env var, explicitly never hardcoded into a template per `LOOSE_ENDS.md` — a security-adjacent requirement, not a style preference) | Medium | Low-medium (financial instructions moving around — care, not complexity) | **Partially** — the reminder automation is autonomous; the instructions-storage decision is Ren's |
| **Stewardship Step 7 — full dispute flow** | `stewardship_disputes` exists in schema with no notification, resolution, or admin-review flow built on top of it. | Design decisions on what a dispute actually looks like in practice (who's notified, what resolution options exist) | Large | Medium | **No** — needs design input before a build plan even exists |
| **Fuzzy business-name matching for do-not-list** | Current matching is exact-normalized; won't catch "Bay Coffee" vs. "Bay Coffee Roasters" as the same business. `GROWTH_LIST.md` suggests `pg_trgm` or Levenshtein distance. | A Postgres extension (`pg_trgm`) — one migration | Medium | Low | **Partially** — logic is autonomous; enabling the extension needs Ren to run it |
| **Seeder relational entry-arc design** | How does someone brought in by a seeder experience arrival — pacing, warmth, where the Founders ask sits in the flow? Named as an open *design* question in `PROJECT_STATE.md`, not yet a build task. | Ren's input on the desired experience | Unknown until scoped | Low | **No** — this is a design conversation first |

---

## 5. Infrastructure and operating readiness

**The authoritative source for this is `docs/FLIGHT-READINESS.md` — preserved in full, not duplicated here.** It is a carefully maintained, actively-updated living document covering real verified costs, usage, safeguards, and growth thresholds for Mapbox, Netlify, and Supabase. Read it before any infrastructure, cost, or scaling investigation, and update it in place rather than re-deriving the analysis — this convention is already established in `CLAUDE.md` and is being reinforced here, not changed.

**Headline state as of its last update (2026-11-27), for orientation only — the full detail, thresholds, and change log live in that document:**
- Effectively $0/month in infrastructure overage at current real traffic, with one standing exception: Mapbox Permanent Geocoding, which has no free tier and bills a flat $5 per 1,000-request block per cycle (currently 1 block/month).
- The previously-largest cost risk — redundant client-side geocoding (~5 calls per map load) — is fixed and deployed (commit `539b28a`).
- Netlify is on the Personal plan ($9/mo, 1,000 credits/mo, auto-recharge **disabled**) — meaning the live operational risk isn't an overage bill, it's the **entire site pausing** if the monthly credit allotment is ever exhausted. Both completed billing periods used well under half the allotment.
- `/api/listings`'s unscoped, unpaginated payload is explicitly named as the most consequential *unaddressed* cost lever for the medium term — see §4.2 above, which inherits this finding directly.
- Supabase's actual plan tier and spend-cap setting were **not verifiable from code** as of the last update — this remains an open verification item, owned by that document, not duplicated here.

Any future infrastructure/cost work should read and update `docs/FLIGHT-READINESS.md` directly. This project guide's role is to point to it, carry forward its highest-level conclusions into the outstanding-work list (§4), and never fork a second copy of that analysis.

---

## 6. Recent development — seeder compensation, content management, and auth (2026-12-02 to 2026-12-08)

This section documents the work completed in the days immediately preceding this audit — the single largest addition to the platform since the original seeder system build (April–May 2026), and the reason this documentation review was requested.

### 6.1 Seeder compensation and referral attribution

**What was built:**
- **Durable referral attribution**: a first-party `cc_ref` cookie (30-day max-age, `SameSite=Lax`), captured site-wide via a root-layout component, with strict first-touch semantics — once set, never overwritten by a later `?ref=` param, and resolution always checks the cookie before any live URL parameter.
- **Listing-conversion attribution**: matches a contributor's email against listings a seeder placed, covering both unclaimed listings (via the placement-time `steward_email`) and claimed ones (via the currently-active steward's email, which may differ) — case-insensitive exact match only, deliberately no fuzzy matching.
- **Attribution precedence and conflict handling**: listing-conversion wins over a referral link when both name the *same* seeder (the earlier act of placing the listing is credited). When they name *different* seeders, the result is a structural conflict — both candidates are recorded as separate rows, both flagged `needs_review`, and **neither accrues any compensation until a human resolves it.** This is enforced at the data layer (via `months_confirmed` starting at 0 and the `invoice.paid` handler's explicit review-status check), not just by convention.
- **Confirmed-vs-projected recurring compensation**: a month only counts once a real Stripe `invoice.paid` event has been processed for it — never assumed from elapsed time. The first month is confirmed at checkout (that payment has already cleared by definition); its invoice ID is captured and recorded so the inevitable later `invoice.paid` event for that same invoice is recognized as a duplicate, not a second month. Capped at 12 months.
- **Refund handling**: one-time gifts are matched exactly via the Stripe checkout session. Recurring refunds beyond month 1 cannot be matched to an exact invoice in the current Stripe API version (confirmed by direct API inspection — `Charge` and `PaymentIntent` genuinely carry no invoice reference), so the system falls back to matching by Stripe customer ID **only when exactly one active referral exists for that customer** — any ambiguity is skipped and logged, never guessed.
- **QR code / referral panel**: each seeder's dashboard now shows their personal link with copy, native share, and a downloadable QR code (client-generated, no new server surface).
- **Manual attribution and payouts**: admin-only capability to credit a seeder for an in-person relationship with no referral link or listing match (grounded in real Stripe invoice history for ongoing subscriptions, never guessed from elapsed time), to record a received Bridge the Commons gift, and to record manual payouts (check, cash, etc. — no payment automation, by design).

**Three real bugs found and fixed during live testing** (all now applied to production via migrations `20261204` and `20261205`):
1. The unique indexes meant to prevent duplicate webhook processing were scoped to the Stripe subscription/session ID alone — which meant a genuine attribution *conflict* (two different seeders, same underlying Stripe object) silently dropped the second disputed row instead of flagging both. Fixed by rescoping the uniqueness to (seeder, Stripe ID) pairs.
2. Recording a Bridge the Commons gift receipt performed two separate, non-atomic writes (create the compensation row, then update the inquiry) — a failure between them could leave a compensation row with no corresponding receipt. Fixed by moving both writes into one Postgres function call.
3. The same non-atomic pattern existed in manual attribution for ongoing subscriptions (referral row, then separately its backing confirmed-invoice rows). Fixed the same way, before it could cause real damage.

**Database changes:** four migrations (`20261202_seeder_compensation_stage1.sql`, `20261203_seeder_content_versions.sql`, `20261204_seeder_referrals_conflict_unique_fix.sql`, `20261205_bridge_gift_received_atomic.sql`), all applied to production. New tables: `seeder_payouts`, `stripe_webhook_events` (webhook idempotency), `seeder_referral_confirmed_invoices` (the actual source of truth for confirmed months), `seeder_content_versions`. Extended `seeder_referrals` and `bridge_inquiries` with attribution/review/refund columns.

### 6.2 Editable welcome email and orientation content

An admin-editable content system for the seeder welcome email and orientation materials, replacing hardcoded template files:
- Append-only version history per content type, with a database-enforced constraint allowing exactly one published version at a time, flipped atomically by a single Postgres function (validates the target exists and matches the content type before touching anything, so a bad call can never leave nothing published).
- Clearly distinct save-draft vs. publish actions; publication is blocked if required functional placeholders (`{{name}}`, dashboard/join links) are missing.
- The original content is preserved as a permanently restorable version, and as an in-code fallback if the table is ever empty.
- Previewing, editing, publishing, and restoring are all guaranteed never to send an email or touch anyone's `orientation_completed_at` — verified directly, not just asserted.

### 6.3 Admin session persistence and sign-out

Addressed a real daily-friction problem (repeated magic-link requests to access the admin dashboard):
- Admin account sessions now last 90 days (every other seeder stays at 30 days — a deliberate, scoped asymmetry, not a blanket policy change).
- Bookmarking an admin page while logged out now redirects to login instead of a bare 404, and a validated `next` parameter carries the intended destination through the magic-link round-trip (rejecting protocol-relative URLs, absolute URLs, path traversal, and any path outside the admin's own namespace — verified against all of those live).
- A real sign-out action now exists (there was none before).

All of the above was verified live against disposable, clearly-marked test fixtures (seeders, listings, referrals, inquiries, payouts), with every fixture confirmed removed afterward via a full-table sweep. No test or financial data was left behind in production.

### 6.4 Documentation reconciliation, map listing API efficiency, and grants audit (2026-12-05)

A follow-up pass requested right after this guide's first edition shipped, to correct two findings in that first edition and complete three pieces of autonomous work:

**Two corrections to the first edition** (both verified directly against current code and git history, not re-asserted from memory):
- The multi-location re-geocode-on-save item was already fixed the day *before* the first edition was written (`5751fd7`/`295b44b`, Dec 1) — the first edition's claim that it was still open came from trusting `FLIGHT-READINESS.md`'s §3 text without re-checking the actual code, which had moved on. Both `FLIGHT-READINESS.md` and this guide are corrected.
- The $12/month step-down display copy was reported as still live on `/founders/join`; it was actually removed Aug 9, 2026 (commit `f917b7f`) and never restored — confirmed by searching the current page source (no match) and git history (`git log -S"settles to"`). The mechanic itself is still unbuilt either way, but there's no live customer-facing promise to reconcile against — see §1.4 and §4.5.

**Map listing API efficiency (done):** see the §4.2 entry above and the payload measurements there.

**Geocoding (checked, no action needed):** confirmed — see the correction above — there was no remaining unnecessary geocoding path. Both the primary-address and multi-location edit paths already only geocode when an address genuinely changed.

**Supabase grants/RLS audit (done, migration written and reviewed, not applied):** see §4.1/§4.1a above for the complete findings and `supabase/migrations/20261205_revoke_anon_authenticated_grants_audit.sql` for the migration itself.

**A real bug found and fixed during the map API work:** the first attempt at region-scoping also tried to scope the `listing_locations` join to just the returned listings' ids via `.in("listing_id", ids)`. Live-tested against the real production data (511 Oregon listings), this produced a ~20KB request URL that exceeded PostgREST/Supabase's ~16KB header limit, failed with a real error, and that error was silently swallowed — dropping every multi-location listing's locations for any state with more than roughly 200 listings. Caught before deploy by measuring actual payloads rather than trusting the logic; fixed by leaving `listing_locations` an unscoped (and harmless — it's a 27-row table) fetch, exactly as it was before, while keeping the real optimization (the `listings` table itself) scoped by state.

### 6.5 Supabase grants audit, completed (2026-12-05, second follow-up)

A further pass that finished the grants/RLS audit: characterized all 6 exposed RPC functions (3 already locked down from this week's own work, 1 pure/harmless string function, and `flag_listing`/`flag_story` investigated directly rather than left as an open question), confirmed no views exist and no client-side code talks to Supabase directly, and found — incidentally, while testing `flag_listing` against a real listing — that anonymous listing-flagging appears to be broken in production right now (a genuine RLS rejection, not a grants issue; see §3/§4.1). The reviewed migration now includes `listing_flags` (safe, since anon can't write there today regardless) and gained a companion rollback script; `story_flags` remains excluded pending one query only Ren can run (no SQL Editor access from here). Full findings: §4.1a. Commit/push status of the map changes from §6.4 was also reconfirmed: `origin/main` and local `HEAD` match exactly at the commit that shipped them.

### 6.6 Outstanding browser-based verification — map region-scoping

Everything about the `/api/listings` region-scoping change (§4.2/§6.4) was verified against real production data at the API level — exact listing counts, multi-location integrity, measured payloads — and by tracing every line of the client code that consumes it. What's genuinely **not yet done** is clicking through the live map in an actual browser: the browser automation tool was unavailable all three times this work was attempted (disconnected extension, including a fresh attempt 2026-12-06 — not retried repeatedly past that, per standing guidance not to spend time on a tool that's reliably unavailable). Nothing found during the code-level verification suggests a problem — this is a normal "see it with your own eyes before fully trusting it" step, not a response to any specific worry. Deployment itself is unaffected — confirmed `5f70542` is live on `origin/main` (§6.7).

**A short checklist to run through yourself** (desktop and mobile, a few minutes each):

1. **Fresh visit, no history** — open `/map` in a private/incognito window. It should load and show listings nationwide, same as before this change (this is the one case that still fetches everything in one call).
2. **Pick a state** — select a state from the dropdown. Confirm listings/pins update to that state only, and nothing looks empty or wrong.
3. **Switch states** — pick a different state, then switch back to the first one. The second switch back should feel instant (it's served from this session's cache, no new network request) — open your browser's dev tools Network tab if you want to see this directly: filter for `/api/listings` and confirm only one request per distinct state per session.
4. **Narrow to a county, then search** — pick a county, then type a search term you know matches something there. Results should look exactly as they did before this change.
5. **Click a pin whose county differs from your current selection** (e.g., while viewing the whole state) — it should re-anchor to that pin's own county and show its popup, exactly as before.
6. **"Home" button** — if you have a saved home location, use "Go home" from a different region and confirm it jumps there correctly.
7. **Multi-location listing** — find one of the known multi-location businesses (e.g. a coffee-roaster chain in Oregon) and confirm all its locations still show as separate pins.
8. **Deep link** — open a real seeder-outreach Email 1 link (or construct one: `/map?state=<State>&county=<County>&listingId=<id>`) and confirm it lands directly on that listing, selected and highlighted, exactly as before.
9. **Mobile** — repeat steps 2–4 on a phone (or your browser's device-emulation mode), since the mobile drawer/search UI is a separate code path from desktop.

If anything in that list looks different from how the map behaved before, that's the signal to come back and dig in — everything above was designed to be invisible to a visitor if it's working correctly.

### 6.7 Community-curation flagging repair and grants finalization (2026-12-06)

Traced the complete flagging workflow end to end — public "Flag this listing"/"Flag this story" UI → `POST /api/listings/flag` / `/api/stories/flag` → the `flag_listing`/`flag_story` Postgres functions → `listing_flags`/`story_flags` — and tested both functions directly against disposable fixtures (never real data) via the service-role key, which bypasses RLS and so reveals each function's true internal logic independent of the anon-specific bug. Full findings, the fix, and the finalized grants migrations are in §4.1/§4.1a; summarized:

- **Both functions' dedup and auto-hide logic are completely correct** — confirmed precisely, not assumed: a repeat same-day flag from one visitor never inflates the count; a different day legitimately counts as a new signal; listings auto-hide at exactly 5 flags, stories at exactly 3.
- **`flag_listing` is broken for real anonymous visitors** — it runs with the caller's own (unprivileged) permissions and its internal write hits `listing_flags`'s RLS policy. `flag_story`, tested the same way, already works correctly for real visitors — strong evidence this is a one-function inconsistency (`flag_listing` was never given the elevated-privilege execution context its sibling already has), not a deeper design problem.
- **The fix is a single `ALTER FUNCTION ... SECURITY DEFINER`** (`supabase/migrations/20261206_flag_listing_security_definer_fix.sql`), resolved dynamically from the live catalog rather than a hardcoded signature, hardened with a locked `search_path`, requiring and changing zero grants — `anon` could already call the function; it just couldn't write once inside it. Comes with a rollback.
- **The grants-hardening migration is finalized**: `story_flags` is now included (proven safe — the real anon path into it already works, and nothing else touches it directly); `listing_flags` is handled by a separate, explicitly-sequenced follow-up migration that only makes sense to run after the repair above is confirmed, kept in its own file so it can't be run too early by accident.
- **A real, separate gap found along the way, not fixed tonight**: no admin surface exists anywhere to review or restore a hidden listing or story — once hidden, the only recourse is a direct Supabase Studio query. Added to §4.3 as a feature decision for Ren, not a repair.
- All testing used disposable fixtures (test listings, test stories, fabricated ip-hashes) created and torn down via the service-role key — nothing in this investigation touched real data, and every fixture was confirmed removed afterward.

None of this was applied to production — all three SQL files (the repair, the general hardening, and the listing_flags follow-up) are written, reviewed, and waiting, each with its own rollback. See §4.1 for the exact order to run them in.

### 6.8 Community-curation flagging — revised approach, Community Review tab built (2026-12-07)

Ren's review of §6.7's findings surfaced a sharper question: the planned SECURITY DEFINER repair would have brought `flag_listing` up to `flag_story`'s level — but `flag_story`'s level was itself found, in that same pass, to be exploitable (a fabricated visitor-identity hash, sent directly to the public RPC, bypasses dedup). Rather than ship a repair that imports a known vulnerability, the whole approach was revised:

- **Both Next.js flag routes now call Postgres through the service-role client**, not the anon-keyed one — fixing the original RLS rejection without any `SECURITY DEFINER` change, and (once the paired migration revokes `anon`/`authenticated` EXECUTE on both functions) closing the direct-RPC path the fabricated-hash exploit actually depended on.
- **Visitor identification was corrected to use Netlify's own `x-nf-client-connection-ip` header** (confirmed via research non-spoofable, set by Netlify's edge per connection) instead of the client-influenceable `x-forwarded-for` the routes were using before — fixed in the shared `app/lib/rateLimit.ts` helper, so every endpoint using it benefits, not just these two routes.
- **Dedup moved from "once per calendar day" to "once per outstanding review cycle"** (a new `reviewed_at` column), resolving the separate multi-day manipulation gap this guide had previously only assessed (§4.1b, old text) without touching either auto-hide threshold.
- **Input validation and rate limiting added**: both routes now validate `reason` against the real option lists, cap `details` at 500 characters, and reuse the existing `createRateLimiter` helper (10/hour/visitor) — no new infrastructure.
- **The Community Review admin tab was built, not just proposed**: a new tab in the existing admin dashboard, listing flagged/hidden listings and stories with outstanding flag counts, reason breakdowns, and full history, with restore/dismiss/retain-hidden actions backed by two new atomic database functions. Its read side is deployable now; its actions depend on the pending migration.
- **The previous `20261206`/`20261207` migration files were deleted** (never applied) and replaced by one consolidated migration, `supabase/migrations/20261208_community_flagging_server_side_repair.sql`, paired with the app code changes above. Its rollback is honest about what it can and can't restore exactly: grants and the new columns, yes; the two functions' real original bodies, only if Query 0 in the diagnostics file is run and saved before the migration is ever applied — neither function's source has been read at any point in this investigation, only its behavior.
- `npx tsc --noEmit`, `npx eslint`, and a full `npx next build` all pass clean against every changed/new file. No production migration applied; no code deployed (pending Ren's review) as of this entry.

Full detail: §4.1b (manipulation findings, now resolved rather than merely assessed) and §4.1c (the built tab).

### 6.9 Production deployment and live verification (2026-12-08)

Both migrations applied and the paired app code deployed. Full sequence:

1. **`20261205_revoke_anon_authenticated_grants_audit.sql` applied** — "Success. No rows returned."
2. **Four commits pushed** (`f426efc`, `a018a21`, `adcd31b`, `ec8ed16`) to `origin/main`, confirmed by Ren.
3. **Netlify deploy confirmed complete** — without Netlify API/CLI access or a GitHub status-check integration for this repo, deployment was confirmed by probing the new `/api/admin/community-review` route (added by this deploy): it returned `404` immediately before the push, then `401 Unauthorized` (route exists, correctly rejects an unauthenticated request) once live — an authoritative, zero-side-effect signal, not an inference. Homepage and `/map` both confirmed `200` alongside it.
4. **`20261208_community_flagging_server_side_repair.sql` applied** — "Success. No rows returned."
5. **Live verification — 16/16 checks passed**, run via a disposable-fixture script (one test listing, one test story, both prefixed `ZZZ_TEST_DO_NOT_USE_`, deleted at the end of the run and confirmed gone by re-querying):
   - Direct `anon` RPC calls to `flag_listing` and `flag_story` with a fabricated visitor hash both now fail with `42501` — the fabricated-hash exploit's actual mechanism (reaching the function at all, outside the trusted route) is closed.
   - The real production routes (`/api/listings/flag`, `/api/stories/flag`) still work end-to-end for a genuine request, and correctly catch a same-visitor repeat as `{"status":"duplicate"}`.
   - Auto-hide thresholds confirmed exactly correct post-deploy: listings hide at exactly 5 flags, stories at exactly 3 — using distinct simulated visitor hashes (the same path `service_role` legitimately uses), not a threshold guess.
   - `admin_resolve_listing_flags`/`admin_resolve_story_flags` each tested for a different outcome (`restore` on the listing, `retain_hidden` on the story): flag rows correctly marked `reviewed_at`/`reviewed_by`, `flag_count` reset to exactly 0, `status` set correctly per outcome, and history rows preserved (not deleted) — 5 and 3 rows respectively, confirmed still present and marked reviewed after the resolve call.
   - **The specific question this whole effort was asked to answer** — restoring a listing without it immediately re-hiding off the old count — confirmed directly: after `restore`, the *same* visitor who was part of the original 5-flag batch flagged the listing again; it was accepted as a fresh flag (not blocked as a stale duplicate), and the listing correctly stayed `active` at `flag_count: 1`, not re-hidden.
   - A nonexistent listing ID still correctly fails on the foreign-key constraint (confirmed via a direct probe against the live route) — referential integrity intact, no path to flag a fictitious listing into existence.
6. **One self-caught error during verification**: the first test run had an off-by-one in the test script's own loop count (not the migration) that under-counted simulated story visitors; corrected and the full suite re-run clean. Noted here for an honest record, not because it reflects a migration defect.
7. **Cleanup confirmed**: both disposable fixtures and all their flag rows were deleted and re-queried to confirm removal. No test data remains in production tables. The temporary verification script was deleted from the repo afterward.

**Not tested in this pass**: the Community Review tab's actual browser UI (clicking the Restore/Dismiss/Retain-hidden buttons visually) — no admin session was available to this process, and logging in as Ren wasn't this process's place to do. The database functions those buttons call were tested directly and confirmed correct (step 5 above); a visual click-through by Ren is still worth doing at his convenience, but is not a known or suspected defect.

**No other unresolved issues from this entire audit.** Both migrations, their rollbacks, the paired app code, and the Community Review tab are deployed and verified correct.

---

## 7. Ongoing maintenance convention

**This file is now the one living project guide.** Going forward:

1. **Update this document whenever meaningful functionality, architecture, an operational decision, or development status changes** — not at some later cleanup pass. "Meaningful" means: a new feature ships, an existing feature's behavior materially changes, a database table or major schema element is added, an infrastructure/cost decision is made (which still also updates `FLIGHT-READINESS.md` directly — the two are complementary, not redundant), or an item in §4's outstanding-work list is completed, started, blocked, or superseded.
2. **§4 (Outstanding work) is the backlog.** When something is completed, move it out of §4 and into §3's "Implemented, deployed, and verified" with a one-line note, rather than just deleting the row.
3. **§3 (Development status) should always reflect current reality**, including honestly naming anything that regressed or turned out to be less finished than previously recorded.
4. **New narrow reference docs** (a research workflow, a draft-copy file, a JSON schema reference) are fine to keep as standalone files when their audience or lifecycle genuinely differs from this guide's — but add a one-line pointer to them in §[Document map](#document-map) so they stay discoverable, and don't let a second "what's the current status" narrative grow in parallel to this one.
5. **`CLAUDE.md`** carries a short pointer to this document (added alongside this audit) so any future session — human or Claude Code — finds it without being told where to look.
6. **`docs/FLIGHT-READINESS.md`** keeps its own independent update discipline (see its own §8 change-log process) — this guide references it, never forks it.

---

## Document map

What every existing doc in this repository is for, and its current status after this audit:

| File | Role | Status |
|---|---|---|
| **`docs/PROJECT_GUIDE.md`** | This document — the authoritative, living overview, inventory, status, and backlog. | **Active — update this one.** |
| `docs/FLIGHT-READINESS.md` | Infrastructure cost, usage, safeguards, and growth thresholds. | **Active, independently maintained** — see §5. |
| `docs/SUSTAINABLE_GROWTH_ARCHITECTURE.md` | Assessment and phased plan for scaling the map/listings data architecture without proportional cost growth — current-state trace, proposed viewport/zoom illumination layer, financial modeling, and a phased rollout (Phase A: privacy cleanup + lights-counter caching; Phase B: geographic architecture). | **Active, independently maintained** — Phase A implemented and locally verified 2026-12-08, not yet deployed (§4.1 of this guide tracks it); Phase B is planning only. Point to it rather than re-deriving this analysis, the same convention as `FLIGHT-READINESS.md`. |
| `CLAUDE.md` | Standing instructions for any Claude Code session (security rule, pointers to the above two docs). | **Active.** |
| `OPERATING.md` | Ren's day-to-day operator runbook — logins, routes, troubleshooting. | **Active, lightly corrected during this audit** (the "admin page 404s if not logged in" line was stale as of the Dec 2026 session-persistence work — fixed). Distinct audience/voice from this guide; kept separate deliberately. |
| `PROJECT_STATE.md` | Detailed session-by-session changelog, Apr–Aug 2026. | **Historical.** No longer the living status doc (that's now this file) — preserved in full as the detailed record of that period. Commits from Aug 13, 2026 onward are recorded only in git history and in this guide's §2/§3, not appended to this file. |
| `PROJECT_MAP.md` | Static architecture snapshot, dated Apr 16, 2026. | **Superseded and stale** — predates the entire seeder system, admin dashboard, Constellation rebuild, compensation system, and more. §1/§2 of this guide replace its role. Preserved for historical reference only. |
| `LOOSE_ENDS.md` | Small deferred items and technical debt. | **Partially superseded** — several items are now resolved (see §3 "Deferred or superseded"); genuinely open items are carried into §4 of this guide. Keep using it for small session-to-session deferrals; graduate anything structural into §4 here instead of letting it live only there. |
| `GROWTH_LIST.md` | Larger architectural additions for when the project matures. | **Partially superseded** — the "Email 1/2/3 Strategic Rewrite" entry is superseded by the Nov 2026 simplification (opposite direction) and should be read as historical. Remaining items are carried into §4.5 of this guide. |
| `OPT_OUT_LAYERS.md` | Canonical design reference for the two-tier opt-out/removal model. | **Active, canonical** — read before touching any `do_not_list` logic. Summarized in §1.4/§2.6 of this guide, not duplicated. |
| `SEEDER_SYSTEM_DESIGN.md` | Original design document for the seeder system. | **Historical** — the system as actually built (§2.3 of this guide) is the current reference; this file documents original intent/design rationale. |
| `GUIDELINES.md` | Listing research and bulk-placement research guidelines (what qualifies, research checklist). | **Active, narrow reference** — kept separate; linked from §2.3. |
| `BULK_PLACEMENT_JSON.md` | Canonical JSON schema for the bulk placement tool. | **Active, narrow reference** — kept separate; linked from §2.3. |
| `SEEDER_RESEARCH_WORKFLOW.md` | How to research businesses for seeding. | **Active, narrow reference.** |
| `SEEDER_ORIENTATION_DRAFT.md` | Original draft of seeder orientation content. | **Historical** — the live, editable version now lives in `seeder_content_versions` (§6.2); this file is the original-intent record. |
| `EMAIL_REWRITE_DRAFTS.md` | Draft copy for an earlier outreach-email rewrite. | **Historical/draft** — superseded by the Nov 2026 simplification; kept for rationale. |
| `COPY_AUDIT.md`, `NAMING_MAP.md`, `MOBILE_MAP_PLAN.md` | Narrow, point-in-time reference docs (copy audit, naming conventions, mobile-map build plan). | **Historical/narrow reference** — not folded into this guide; consult directly if working in those specific areas. |
| `README.md` | Standard repo README. | **Active**, unrelated to this convention. |

---

*This document was produced by a full reconciliation pass against the live codebase, live database schema, complete migration history, and git log through commit `b8e8f66` (2026-12-02); updated 2026-12-05 across three same-day passes that corrected two findings, shipped the state-scoped `/api/listings` change, and completed a read-only Supabase grants/RLS audit; updated 2026-12-06 after root-causing and writing a fix for the anonymous-listing-flagging bug; updated 2026-12-07 after that fix was revised (service-role-only architecture, closing a second vulnerability found in `flag_story`) and reconciled twice against real catalog results Ren ran directly (Query 0 through 6); updated 2026-12-08 after both migrations were applied to production, the paired app code was deployed via Netlify, and 16/16 live verification checks passed against disposable fixtures — see §6.9 for the full record. As of this entry, the community-flagging repair, the grants hardening, and the Community Review admin tab are live, deployed, and verified, not just written.*
