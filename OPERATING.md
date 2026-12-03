# How I Operate Canary Commons

*The everyday operator's guide to the platform I built — how to log in, what each of my pages does, where the logins live, and what I can only do outside my own UI.*

## My login address

https://canarycommons.org/ren/login

### How to get in (do this first, every time)

As of December 2026, my admin session lasts 90 days, so most days I shouldn't need this at all — I can just go straight to https://canarycommons.org/ren/admin and it opens. The steps below are for the (now rare) case where the session has actually expired or I'm on a new device:

1. Go to my login address: https://canarycommons.org/ren/login — or just try https://canarycommons.org/ren/admin directly; if I'm logged out it now sends me to the login page automatically instead of a dead-end 404.
2. Enter my admin email. Use the same email registered as founder/admin — a different address keeps bouncing to a 404.
3. Check my inbox for the magic-link login email. Click the link (good for 30 minutes). That sets my session and sends me straight back to whatever admin page I was trying to reach.
4. A "Sign out" button now exists in the top-right of the admin page, if I ever need to end my session deliberately (e.g. on a shared device).

A 404 on /ren/admin now only means a genuine mismatch (wrong handle, wrong email) — being simply logged out redirects to the login page instead.

## Most common task — re-send a seeder's welcome/invite email

1. In Supabase Studio, open the `seeders` table, find her row, correct the email field, save. (The admin page can't edit emails — only Supabase can.)
2. Go to https://canarycommons.org/ren/admin, find her in the list, click "Resend welcome" on her row. It sends to whatever email is now in her row.

Order matters: fix the email in Supabase first, then resend — otherwise it goes to the wrong address again.

## My pages (operator routes — log in first)

- https://canarycommons.org/ren — My seeder dashboard. See all placed listings with status badges, place new listings, trigger Email 1 to stewards, copy outreach letters for contact-form-only businesses, see recognition credits, copy my direct invitation link.
- https://canarycommons.org/ren/admin — Admin hub. Tabs: Seeders (create new seeders, placement counts, resend welcome), Constellation (manage topics/approaches/examples), Affiliates (manage contributors and Online Resources), and Compensation (every seeder's balance, Bridge the Commons inquiries with a "record received" action, manual attribution, manual payout recording). Gated to me only; returns 404 to anyone else.
- https://canarycommons.org/ren/admin/edit — Edit the seeder welcome email and orientation content directly (no code deploy needed). Save-draft vs. publish are separate actions; full version history with restore.
- https://canarycommons.org/ren/admin/preview — Read-only preview of the welcome email and orientation exactly as a seeder sees them.
- https://canarycommons.org/ren/place — Place one listing. Single placement form: name, description, category, practices, location, website, steward email. Geocodes automatically; fires Email 1 if a steward email is given.
- https://canarycommons.org/ren/place/bulk — Place listings in bulk. Paste a JSON array, review each as an editable card, place one at a time. Up to 50 per batch.
- https://canarycommons.org/ren/map-view — Cross-seeder map view. Every seeder-placed listing across the whole map, grouped by state/county with attribution. For spotting gaps and avoiding duplicates.
- https://canarycommons.org/ren/start — Seeder orientation. The orientation every new seeder completes before accessing their dashboard. Revisit anytime from the dashboard footer.
- https://canarycommons.org/ren/login — My login (magic link). Enter my email, get a 30-minute login link, click it, land on the dashboard with a 30-day session cookie. This is my login address.
- https://canarycommons.org/founders/join — Tending / contribution page. Public-facing — also where I test the checkout flow. Three tiers ($18/$28/$42) plus the one-time gift path.

## My key files — where things are written down

When I lose the thread, I start here. Every session opens by reading the first three.

- docs/PROJECT_GUIDE.md — The authoritative, living project guide: architecture, full feature inventory, development status, and outstanding work. Read this first.
- PROJECT_STATE.md — Detailed session-by-session changelog through Aug 2026. Historical now — current status lives in PROJECT_GUIDE.md.
- LOOSE_ENDS.md — Small deferred items and technical debt.
- GROWTH_LIST.md — Future architectural additions, for when the project matures.
- OPERATING.md — This guide — how to run the platform day to day.
- NAMING_MAP.md — Canonical reference for the Online Resources vs. affiliate_resources naming split.
- SEEDER_RESEARCH_WORKFLOW.md — How to research businesses for seeding listings.
- BULK_PLACEMENT_JSON.md — The JSON format for bulk listing placement.
- EMAIL_REWRITE_DRAFTS.md — The steward outreach email drafts.
- CLAUDE.md — Standing instructions for Claude Code (including: never print secrets).

Session rhythm: open by reading PROJECT_STATE.md, LOOSE_ENDS.md, and GROWTH_LIST.md; close with a Claude Code prompt that updates PROJECT_STATE.md.

## Systems & logins (fill in my login email once)

- GitHub — the source code repository. https://github.com — logged in as: (fill in). Check: commit history.
- Netlify — hosts the live site; stores environment variables; runs the daily outreach function. https://app.netlify.com — logged in as: (fill in). Check: deploy status, build logs, env vars, Functions.
- Supabase — the database & backend (founders, listings, seeders; auth; incoming webhooks). https://supabase.com/dashboard — logged in as: (fill in). Check: Table Editor, SQL Editor, logs.
- Resend — sends all outgoing mail (seeder welcome, steward outreach, confirmations, digest). https://resend.com — logged in as: (fill in). Check: email logs & delivery status; domain verification.
- Stripe — all founder payments (subscriptions, one-time gifts, webhooks). https://dashboard.stripe.com — logged in as: (fill in). Check: payments, customers, subscriptions, webhook logs.
- Mapbox — renders the map tiles & styling on /map. https://account.mapbox.com — logged in as: (fill in). Check: access token, monthly usage.
- Domain / DNS — where canarycommons.org is registered and points from. (fill in registrar URL) — logged in as: (fill in). Check: DNS records, domain renewal date.
- Mailbox — the founder@canarycommons.org inbox. (fill in mail host URL) — logged in as: (fill in). Check: sending/receiving founder mail.
- AWIN — affiliate network behind Online Resources (awin1.com redirects). https://www.awin.com — logged in as: (fill in). Check: affiliate links, tracking, payouts.
- Google Drive — where I keep docs & reference files like this one. https://drive.google.com — logged in as: (fill in). Check: saved documents.

Security: Never put API keys, service-role keys, webhook secrets, or .env contents in this document. Keys live inside each service's settings and in Netlify's environment variables — this file only holds where things are, not the keys themselves.

## Things I can only do outside my own pages

- Edit a seeder's email, name, or handle — Supabase Studio → seeders table → edit the row directly.
- Deactivate a seeder — Supabase Studio → set active = false on their seeders row.
- View/manage founders (contributors) — Supabase Studio → founders table (no admin UI for this).
- View/manage seeder referral payouts — now mostly doable directly in the Compensation tab (balances, manual attribution, manual payout recording). Supabase Studio → seeder_referrals table is still the place for anything the tab doesn't cover (e.g. correcting a row by hand).
- Cancel or refund a Stripe subscription/payment — Stripe Dashboard → Customers or Payments.
- Review synonym candidates — Supabase Studio → synonym_candidates table (status = pending). Monthly digest email has a deep link.
- Clean up test data — Supabase Studio → delete test rows from founders and seeder_referrals.
- Run the outreach cron manually — Netlify → Functions → seeder-outreach → trigger manually (else runs daily 6am Pacific).
- Check bounce/complaint status — seeder dashboard shows bounce info per listing; raw data in listings.bounce_info; Resend shows delivery logs.
- Rotate API keys — rotate in Stripe / Supabase / Resend, then update in Netlify env vars + local .env.local.
- Update Stripe price IDs (repricing) — Stripe → create new Prices, then update STRIPE_PRICE_TIER_1/2/3 in Netlify env vars + .env.local.
- Verify steward claims manually — Supabase Studio → stewardship_claims + stewards tables, or /api/steward/reverify with the old token.
- Remove a listing (admin) — steward or seeder can do it through their flows; for admin removal, edit do_not_list_level in Supabase.
- Review a hidden (over-flagged) listing or story — use the new **Community Review** tab in the admin dashboard (added Dec 2026): Restore, Dismiss, or Retain Hidden, with full flag history. Its action buttons depend on the pending database migration (docs/PROJECT_GUIDE.md §4.1/§4.1b) — until that's applied, fall back to Supabase Studio → listings or stories table → filter status = hidden, set status back to active.

## Troubleshooting — start here when something's off

- /ren/admin shows 404 — Not logged in. Go to /ren/login first, click the magic link, then reopen /ren/admin.
- Someone didn't get an email — Supabase (is the address right?) → Resend logs (did it send / bounce?).
- Site is down or a change didn't show up — Netlify → latest deploy + build log.
- A payment didn't record — Stripe (payment + webhook logs) → Supabase (did the row land?).
- Map won't load — Mapbox → token + usage.
- Email sending as wrong address / not at all — Resend → domain verification → then DNS records.
- "Flag this listing" doesn't work for visitors — known bug as of Dec 2026, revised fix written but not yet run (docs/PROJECT_GUIDE.md §4.1/§4.1b). "Flag this story" currently works for visitors but is being closed off to direct API abuse by the same pending migration — no visible change for real users either way.

---

*Last updated: _____________  •  Maintained by Ren*
