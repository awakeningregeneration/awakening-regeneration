# Canary Commons — Seeding Guide

**Status:** canonical, authoritative reference for how to seed listings — business structures, the bulk-JSON specification, multi-location/group-listing functionality, and the standard county-seeding workflow.
**Last updated:** 2026-12-09, built by reading the actual current implementation (`app/[handle]/place/bulk/BulkPlacePageClient.tsx`, `app/api/seeder/place-listing/route.ts`, `app/api/seeder/save-listing/route.ts`, `app/edit/[id]/page.tsx`, `app/lib/resolveLocationCoordinates.ts`, `app/map/MapPageClient.tsx`), not by trusting prior docs — see §6 for two real corrections this surfaced.

**Referenced from:** `docs/PROJECT_GUIDE.md` (§2.3, §4.2, Document map).
**Supersedes, for JSON schema / categories / practices specifically:** `BULK_PLACEMENT_JSON.md` and `GUIDELINES.md` §3 (both now carry a pointer here — see §6). Their research-criteria content (`GUIDELINES.md` §1–2, `SEEDER_RESEARCH_WORKFLOW.md`) is still the reference for *what qualifies* and is linked from §4 below rather than duplicated.

---

## 1. Business structures

Canary Commons' data model supports exactly two structures today. Everything else is a product/placement *decision* about which of these two to use, not a third structure the system itself understands.

| Structure | How it's represented | Notes |
|---|---|---|
| **Independent, single-location business** | One `listings` row. | The default case — most listings. |
| **One owner/organization running multiple branches ("same team")** | One `listings` row (the primary location) + one `listing_locations` row per *additional* location, linked by `listing_id`. | This is "group listing" / multi-location support. One steward, one moderation history, one set of categories/practices for the whole business. |
| **Franchise with independently owned locations** | **Separate, unlinked `listings` rows — one per location.** | There is no database-level "franchise" or "chain" concept. The bulk tool's own UI explicitly names this: selecting "Independently owned" for a multi-location business tells you to *"Add each location as its own card in the batch instead."* Each location gets its own steward, own moderation history, own everything. |
| **An existing business expanding into additional counties/states** | Depends on ownership: if the *same* steward/team runs the new location, it should become a new `listing_locations` row on the *existing* `listings` row (§3). If it's independently run (e.g. a franchise), it's a new, separate `listings` row. | See §3 for exactly how to do the former — it is **not** a simple append (see the warning there). |
| **Distinct programs operated by one organization** | **Separate `listings` rows, informally linked only by matching website/contact domain.** | Confirmed during the 2026-12-09 Clark County duplicate review: Wheel House Bicycle Shop and Revival House Thrift Store share an address and both link to `sheltered.org`, read as two distinct programs of one nonprofit, not the same business — the system has no "parent organization" field; the only signal is a shared website domain, read by a human, not enforced by any code. |

**There is no partial/hybrid option.** A business is either one `listings` row with linked `listing_locations` rows (same steward, same categories/practices, same moderation history for all of it), or it's multiple independent `listings` rows with nothing connecting them in the schema. Choose based on who actually owns/operates each physical location, not on how the brand presents itself.

---

## 2. Existing functionality

### 2.1 Group listings and multi-location support

A `listings` row's primary address lives on the row itself (`address`/`city`/`state`/`county`/`lat`/`lng`). Any *additional* locations for the same steward live in `listing_locations`, one row per location, each with its own `address`/`city`/`state`/`lat`/`lng` (geocoded independently) and an unused `county`/`label` column (see §5).

The public map (`MapClient.tsx`) plots every location — primary and linked — as its own pin, all sharing the parent's `listing_id` for popup/sidebar lookup. Multi-location listings are currently rare (27 `listing_locations` rows total, system-wide, as of 2026-12-09).

**Conditional re-geocoding (verified live 2026-12-09):** editing a multi-location listing only re-geocodes a location whose address actually changed — matched by content against the existing rows — so an unchanged location keeps its stored coordinates and never spends a paid Mapbox Geocoding call. This applies to both the primary address (`app/lib/geocodePrimaryAddress.ts`) and every linked location (`app/lib/resolveLocationCoordinates.ts`).

### 2.2 How ownership and franchise distinctions are represented

As in §1: same-team branches → linked `listing_locations`; independently-owned locations (including franchises) → separate, unlinked `listings` rows. This choice is made once, at placement time, via a radio control ("Same steward — one listing, multiple locations" vs. "Independently owned — place as separate listings") in both the bulk tool and the single-listing form. **It is a UI nudge, not an enforced data constraint** — nothing stops two independently-placed listings from secretly being the same business, which is exactly the failure mode the 2026-12-09 Clark County duplicate review found three times (RichlandHub Coffee/Richland Hub, the two Habitat Store listings, Kafiex Roasters/Kafiex Roasters - Coffee Lab — all placed as separate listings by the same seeder, evidently without realizing each pair was the same business). **Check for this before placing anything that might already exist** — see §4.

### 2.3 Bulk seeder capabilities

The bulk tool (`/[handle]/place/bulk`) accepts a JSON array (max 50 items), parses each into an editable review card, and places each one individually through `/api/seeder/place-listing` — the same endpoint the single-listing form uses. As of this guide, it **does** support multi-location businesses: a `locations` array with more than one entry in a bulk item is detected, split into an editable primary address plus "Additional locations" cards, and sent through as a real `locations` payload on placement. *(`BULK_PLACEMENT_JSON.md` states the opposite — that this is unsupported — which was true at some earlier point but is no longer accurate; see §6.)*

It does **not** support adding a location to an *already-existing* listing — bulk placement only creates new listings. See §3 for the correct way to extend an existing one.

### 2.4 Duplicate detection and legitimate separate-location handling

`app/lib/duplicateCheck.ts` is the shared matching logic, used both by the pre-placement "check duplicate" preview and the authoritative check inside `/api/seeder/place-listing` itself (run before geocoding, so a rejected duplicate never spends a paid Mapbox call). The rule: **same normalized business name AND same normalized city**; when both sides also have an address, the addresses must agree too (this is what lets two genuinely separate locations of the same business in the same city coexist without a false positive). The check runs against a candidate's *primary* address and *every* entry in its `locations` array, against both existing listings' primary addresses and their own linked `listing_locations` rows.

**What this does not catch, confirmed during the 2026-12-09 review:** two independently-placed top-level `listings` rows for the same real business under different names (e.g. "Richland Hub" vs. "RichlandHub Coffee") — the name-normalization isn't fuzzy enough to catch that, and nothing cross-checks shared contact emails or website domains at placement time. **Always search by website/contact email, not just name, before placing a new listing** — see §4.

**Legitimate separate locations sharing an address** (confirmed real examples, not duplicates): Wheel House Bicycle Shop / Revival House Thrift Store (same nonprofit, two distinct retail programs); Razo's Tacos / Vancouver Farmers Market (likely coincidental — a market vendor's own restaurant address). Same address does not automatically mean duplicate — check business name, website, and nature of the business before concluding either way.

### 2.5 How to append a location to an existing business

**This is not a simple "add one" operation — read this before doing it.** See §3 for the full, exact procedure.

### 2.6 Stewardship implications for grouped and independently owned locations

A "same team" multi-location listing has **one** steward relationship for the entire business — one `steward_email`, one claim/verification flow, one moderation history (`listing_flags`), covering every linked location together. Flagging, hiding, claiming, and outreach all operate at the parent-listing level; there is no per-location moderation or per-location steward.

Independently-owned locations (separate `listings` rows) each get their **own**, completely independent steward relationship, claim flow, and moderation history — confirmed during the 2026-12-09 review, where each of the six duplicate-pair listings had its own (empty) `stewards`/`listing_flags` records and its own separately-sent Email 1.

---

## 3. Exact bulk-seeder JSON specification

Verified directly against the live server-side validation in `app/api/seeder/place-listing/route.ts` and the bulk client's own parsing (`BulkPlacePageClient.tsx`) — not copied from the older doc.

### 3.1 Top-level fields, per item in the array

| Field | Required? | Type | Notes |
|---|---|---|---|
| `business_name` (or `title`, or `name`) | **Required** | string | ≥ 2 characters. All three keys map to the same `title` column. |
| `description` | **Required** | string | 10–2000 characters. |
| `category` | **Required** | string[] | 1–5 values, must be from §3.2. Invalid values are silently stripped — if this strips everything, the card is left with zero categories and placement will fail until one is added in the review UI. |
| `city` | **Required** | string | Independent of `address` — the geocoder needs it explicitly. |
| `state` | **Required** | string | Full name preferred ("Washington"), not abbreviation; abbreviations are normalized but don't rely on it. |
| `address` | **Required** | string | Full street address. |
| `practices` | Optional but validated | string[] | Must be from §3.2; invalid values are silently stripped. The server rejects placement if the resulting array is empty — **at least one valid practice is actually required**, despite "optional" framing in older docs. |
| `website` | Optional | string | Must parse as a URL (scheme optional, `https://` assumed). |
| `steward_email` | Optional | string | Must contain `@` and `.`. If present and `no_public_email` is not `true`, **Email 1 fires immediately on placement.** |
| `no_public_email` | Optional | boolean | Default `false`. `true` masks the email publicly and suppresses Email 1 even if `steward_email` is set. |
| `venue_name` | Optional | string | A venue/suite qualifier, prepended to `address` on the primary listing. |
| `zip` | Optional | string | |
| `locations` | Optional | array of `{address, city, state, venue_name?, zip?}` | **Only meaningful with 2+ entries** — see §3.3. A single-entry array is treated as no multi-location at all. |
| `override_do_not_list` | Optional | boolean | Bypasses the do-not-list check; normally left unset. |

### 3.2 Canonical vocabulary — verified against the live server-side validation set, not the older docs

**Categories (11 — unchanged from older docs):**
```
Food & Nourishment
Home & Shelter
Health & Wellbeing
Energy & Infrastructure
Land & Ecology
Materials & Goods
Learning & Education
Travel & Movement
Community & Culture
Conflict Transformation & Repair
Finance & Systems
```

**Practices (33 — `BULK_PLACEMENT_JSON.md` and `GUIDELINES.md` both list only the first 27; the 6 at the end are real, currently valid, and already in production use on real listings):**
```
Organic
Regenerative
Permaculture
Fair Trade
Biodegradable
Compostable
Recycled Materials
Upcycled Materials
Low Waste
Zero Waste
Local
Worker-Owned / Cooperative
Community Owned
Renewable Energy
Educational
Accessible / Sliding Scale
Volunteer Run
Nonprofit / Mission Driven
Indigenous Led
Women Led
Trauma-Informed
Restorative
Somatic
Nonviolent
Peer Supported
Community Led
Justice-Oriented
Natural Practices
Non-GMO
Grass-Fed
Ethically Sourced/Raised
Free-Range
Organic Options
```

### 3.3 Complete examples

**Independent, single-location business:**
```json
{
  "business_name": "A Leap of Taste",
  "description": "Downtown café and grocery sourcing locally from regional farms. Community gathering space with rotating local art.",
  "category": ["Food & Nourishment"],
  "practices": ["Local", "Community Owned"],
  "city": "Klamath Falls",
  "state": "Oregon",
  "address": "907 Main St, Klamath Falls, OR 97601",
  "website": "https://aleapoftaste.com",
  "steward_email": "hello@aleapoftaste.com"
}
```

**One owner/team with three physical locations ("same team" group listing)** — put the array under `locations`; the first entry becomes the primary address, the rest become linked `listing_locations` rows on the same listing:
```json
{
  "business_name": "Cascadia Roasting Collective",
  "description": "Worker-owned coffee roaster sourcing direct-trade beans, with three Washington cafés sharing one roasting program and one set of sourcing practices.",
  "category": ["Food & Nourishment", "Community & Culture"],
  "practices": ["Fair Trade", "Worker-Owned / Cooperative", "Local"],
  "website": "https://cascadiaroasting.example.com",
  "steward_email": "hello@cascadiaroasting.example.com",
  "locations": [
    { "address": "100 Main St", "city": "Vancouver", "state": "Washington" },
    { "address": "200 Broadway", "city": "Camas", "state": "Washington" },
    { "address": "300 4th Ave", "city": "Ridgefield", "state": "Washington" }
  ]
}
```
Note: `city`/`state`/`address` are **not** also set at the top level here — when `locations` has 2+ entries, the first entry supplies the primary address instead. (You *can* also set top-level `city`/`state`/`address` redundantly; the parser's first `locations` entry wins and overwrites them, so it's safer to just omit them.)

**Franchise with independently owned locations** — do **not** use `locations`. Submit each as its own separate item in the batch array:
```json
[
  {
    "business_name": "Green Drop Garage - Vancouver",
    "description": "Independently owned eco-conscious auto repair shop, part of the Green Drop Garage franchise network.",
    "category": ["Travel & Movement", "Materials & Goods"],
    "practices": ["Recycled Materials", "Low Waste"],
    "website": "https://www.greendropgarage.com/locations/vancouver/",
    "city": "Vancouver",
    "state": "Washington",
    "address": "3800 Main St"
  },
  {
    "business_name": "Green Drop Garage - Portland",
    "description": "Independently owned eco-conscious auto repair shop, part of the Green Drop Garage franchise network.",
    "category": ["Travel & Movement", "Materials & Goods"],
    "practices": ["Recycled Materials", "Low Waste"],
    "website": "https://www.greendropgarage.com/locations/portland/",
    "city": "Portland",
    "state": "Oregon",
    "address": "123 SE Example Ave"
  }
]
```

**Multiple unrelated businesses in one batch ("a group of listings," i.e. the array itself):** any JSON array with more than one item is simply a batch — each item is placed independently, with no relationship implied between items unless you explicitly link locations via one item's own `locations` array (per the "same team" example above). There is no other "grouping" mechanism.

### 3.4 Email requirements and outreach implications

- `steward_email` present + `no_public_email` not `true` → **Email 1 fires immediately on placement**, queued and sent within the hour by the email-queue worker. This happens once per `listings` row — so two separately-placed listings for the same real business, both with the same contact email, both receive it (confirmed: this happened to two of the three duplicate pairs found 2026-12-09, each contacted twice before the duplicates were caught and merged).
- `steward_email` omitted or empty → `outreach_status` starts at `not_started`; Email 1 can be triggered later from the seeder dashboard once an email is added.
- A "same team" multi-location listing has exactly one `steward_email` and one outreach cadence for the whole business, regardless of how many locations it has.
- Placing an independently-owned location as its own listing means its own, separate outreach cadence — **check whether the brand/contact has already been emailed under a different listing before placing it again.**

---

## 4. Standard county-seeding workflow

1. **Retrieve existing primary and secondary locations for the target county.** Pull the *entire relevant state* from `listings` (not just the one county) plus the *entire* `listing_locations` table, and filter locally — a county-only query on the primary listing misses secondary locations whose parent is tagged to a different county (see §5.1). This is exactly what the 2026-12-09 Clark County pull did, and it's what surfaced the Red Leaf Camas location that a naive county-filtered query would have missed entirely.
2. **Check for duplicates across county and state boundaries, not just within the target county.** Build normalized-address and normalized-name clusters across the *whole* dataset, not just the target county — the Red Leaf case spans two counties (Cowlitz primary, Clark-County location) and would not have been caught by a Clark-only duplicate scan. Also check by **website domain and contact email**, not name alone — three of the four duplicate pairs found 2026-12-09 had different names but identical contact emails or website domains.
3. **Research and verify new candidates** against the qualifying criteria in `GUIDELINES.md` §1–2 and `SEEDER_RESEARCH_WORKFLOW.md` (not repeated here — those remain the canonical source for *what belongs on the map*, this guide only covers *how to represent and submit it*).
4. **Distinguish a genuinely new business from a new location of an existing one.** Before treating a research find as "new," check it against the existing-listings pull from step 1 by name, address, website, *and* contact email. If it's a new branch of a business already on the map:
   - Same steward/team → it's a new `listing_locations` row on the existing listing, **not** a new bulk-JSON item (see step 6).
   - Independently owned (franchise) → it's legitimately a new, separate listing.
5. **Prepare compatible JSON** using the exact field names and vocabulary in §3. For a genuinely new business, use the appropriate example from §3.3. For a new location of an *existing* same-team business, do **not** put it in the bulk JSON — go to step 6 instead.
6. **Appending a location to an existing business — the part most likely to go wrong.** `prepareLocationSync`/`applyLocationSync` (`app/lib/resolveLocationCoordinates.ts`), used by both the seeder edit route and the steward edit route, treat a submitted `locations` array as the **complete, authoritative set** for that listing, not an incremental append. Submitting only the one new location would **delete every other existing location on that listing.**
   - **Safe path (recommended):** use the actual `/edit/[id]` page in a browser, signed in as the seeder who placed it (or as the steward, if claimed). It fetches the listing's current locations and pre-populates them automatically (`hadExistingLocationsRef` in `app/edit/[id]/page.tsx`) — add the new location as an additional card, save, and the existing ones are preserved correctly by construction.
   - **Programmatic path (no bulk-JSON equivalent exists for this):** `POST /api/seeder/save-listing` with `listing_id` plus a `locations` array containing **every existing location, unchanged, plus the new one appended** — fetch the current state first (e.g. via `GET /api/listings`, which includes each listing's `locations`), then resubmit the full set. Omitting an existing location from this array will remove it.
7. **Validate** the prepared JSON against §3 before pasting into the bulk tool — correct field names, categories/practices from the real vocabulary (not the stale 27-practice list), and multi-location structured correctly per §3.3.
8. **Seed** via `/[handle]/place/bulk`, reviewing each card (the tool will flag likely duplicates against its own live check) before placing.
9. **Verify** afterward: re-pull the county (and, per step 1, the whole state) to confirm the new listing(s) appear correctly, no location rows were lost from an edited existing listing, and the county-level view shows what's expected given the limitation in §5.1.

---

## 5. Known limitations

### 5.1 Cross-county secondary-location visibility — open, documented in `docs/PROJECT_GUIDE.md` §4.3

`listing_locations` has a `county` column. The read path (`GET /api/listings`) already selects it, and the map client already prefers it (`loc.county ?? l.county`) when present — but **no insert path anywhere in the codebase ever sets it.** Across the whole table, exactly one row (unrelated to any county discussed here) has it populated, almost certainly a manual edit. The public map's county-scoped view filters strictly on the *parent listing's own* `county`, with no per-location override, so a secondary location physically in County A is invisible from County A's map view whenever its parent listing is tagged to County B. Confirmed concrete case: Red Leaf Organic Coffee's Camas, WA location, invisible under "Clark County" because its parent is tagged "Cowlitz County." This is why two separate `listings` rows for the same brand across two counties cannot currently be safely consolidated into one — whichever single county the merged listing is tagged with, the *other* county's view loses pins it correctly shows today. Fixing this needs a write-path fix plus a one-time backfill; no schema change required (the column already exists).

### 5.2 `listing_locations.label` — schema exists, nothing uses it

Same shape of gap as above but lower-stakes: the column is selected by the read path and would let a location carry a human name (e.g. "Downtown" vs. "Airport branch"), but nothing in the seeder form, bulk tool, or edit page ever sets or displays it.

### 5.3 Franchise/ownership distinction is UI guidance only, not enforced

As in §1/§2.2 — nothing in the schema or server-side validation prevents the same real business from being placed as multiple independent `listings` rows, or prevents a franchise location from being incorrectly linked as a `listing_locations` row under someone else's listing. This is caught only by careful research (§4) or after the fact during a duplicate review, as happened 2026-12-09.

### 5.4 Functionality available only outside the bulk tool

| Capability | Bulk tool (`/place/bulk`) | Single-listing form (`/place`) | Edit (`/edit/[id]`) |
|---|---|---|---|
| Place a new single-location listing | Yes | Yes | — |
| Place a new multi-location ("same team") listing | **Yes** (a real, working feature — despite older docs saying otherwise) | Yes | — |
| Add a location to an *already-placed* listing | **No** — no bulk-JSON path exists for this | — | Yes (pre-populates existing locations safely) |
| Place more than 50 listings in one submission | No (hard cap) | N/A (one at a time anyway) | N/A |

### 5.5 What this guide does not claim

This guide documents what the current implementation actually does, verified by reading the real code on 2026-12-09, not an aspiration or a planned feature. Anything not explicitly described above (a true franchise/chain data model, per-location moderation, per-location county attribution, location labels) is **not implemented** — treat its absence as confirmed, not as an oversight in this document.

---

## 6. Corrections this guide made to prior documentation

- `BULK_PLACEMENT_JSON.md` states multi-location (`locations` array) is "not supported in bulk placement" and is silently ignored. **This is no longer true** — the bulk tool's parser detects it, builds a proper review UI for it, and sends it through to placement exactly like the single-listing form. Likely true at some earlier point in the tool's development and never updated after the feature was added.
- `BULK_PLACEMENT_JSON.md` and `GUIDELINES.md` both list only 27 canonical practices. **The live, server-enforced list has 33** — `Natural Practices`, `Non-GMO`, `Grass-Fed`, `Ethically Sourced/Raised`, `Free-Range`, and `Organic Options` are real, valid, and already used by real listings (confirmed in the Clark County data pulled 2026-12-09), but are missing from both older docs.

Both older docs now carry a short pointer to this guide for their JSON-schema/vocabulary sections; their research-criteria content remains the reference for that topic and was not touched.
