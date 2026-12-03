# CLAUDE.md — Canary Commons

## Project guide

Before investigating what's built, what's in progress, or what's outstanding, read **[`docs/PROJECT_GUIDE.md`](docs/PROJECT_GUIDE.md)** first — it's the single living reference for architecture, the full functionality inventory, development status, and the outstanding-work backlog. Update it whenever meaningful functionality, architecture, an operational decision, or development status changes — see its own §7 for the convention.

## Infrastructure cost and flight-readiness

Before investigating Mapbox/Netlify/Supabase cost, scaling, rate limits, or launch-readiness questions, read **[`docs/FLIGHT-READINESS.md`](docs/FLIGHT-READINESS.md)** first — it's the maintained record of prior findings, verified safeguards, decisions already made, and open questions. Update it rather than re-deriving the analysis from scratch.

## Security — never print secrets

**Hard rule for every session:** Never print, echo, or display secret keys, service-role keys, API keys, tokens, webhook secrets, or .env contents — not in commands, not in curl calls, not in output, not in summaries. When querying Supabase or any credentialed service, read the key from the environment (e.g. `$SUPABASE_SERVICE_ROLE_KEY`) so it never appears as literal text. Redact any credential that would otherwise show.
