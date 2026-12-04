# Canary Commons — Database Backup and Recovery

**Status:** procedure established, first production backup taken and verified, recurring schedule **installed and tested** (2026-12-04, at explicit request). Database password was reset after an earlier accidental exposure in this process's own terminal output; production functionality was independently confirmed unaffected (§5 live checks — the app authenticates via Supabase's REST API with the anon/service-role keys, never the raw Postgres password). No backup has been deleted without approval. No production database operation beyond the backup itself (a read-only `pg_dump`) has been performed — all restore verification ran against disposable local databases only.
**Date:** 2026-12-09, updated 2026-12-04 (backup location moved to `~/Canary-DB-Backups/` to avoid granting Full Disk Access — see §2.5; failed-dump cleanup trap added; first real backup, restore test, and scheduled-job test all completed and verified).
**Why this exists:** Supabase's Free plan provides no automatic backups at all (confirmed in the dashboard — the Backups section is empty with no scheduled snapshots). Until that changes (a paid plan tier), this document and the scripts it describes are the *entire* backup story for the production database.

---

## 1. Audit of existing backup archives

Reviewed, not deleted: `~/Desktop` and `~/Downloads`, specifically the items that looked backup-related, plus the file you named, `AR_supabase_backup.zip`.

| Location | Date | Contains a real database dump? | Assessment |
|---|---|---|---|
| `~/Desktop/Canary-Backup-2026-08-24/canary-database-2026-08-24.dump` | Aug 24, 2026 | **Yes** — a genuine `pg_dump` custom-format dump, 485KB. | **The single most valuable file in this entire audit.** This is the only actual database backup found anywhere, and it is already ~107 days old as of today. Nothing else reviewed contains database content at all. |
| `~/Desktop/Canary-Backup-2026-08-24-ENCRYPTED.zip` | Aug 24, 2026 | Yes — same dump, confirmed by matching filename/size/date inside the zip. | **Fully redundant** with the row above — this zip is the same dump plus a code snapshot (`canary-code/`, Aug 10, 2026), bundled together. Despite the name, the archive's file listing is readable without a password; whether *extraction* requires one wasn't tested (extraction wasn't necessary to confirm redundancy, and attempting it risked nothing but seemed unnecessary to actually do). Keeping both is harmless — nothing has been deleted — but going forward there's no need to keep maintaining this one as a separate thing from the directory above. |
| `~/Desktop/AR_Backups/ar_mvp_app2_2026-04-10.zip` + its extracted `ar_mvp_app2_2026-04-10/` directory | Apr 10, 2026 | No — code only. | **Superseded by git.** This project's git history starts 2026-03-04 with 234 commits of fine-grained history — strictly more complete and more granular than a single code snapshot from one date in April. No unique recovery value. |
| `~/Downloads/ar_mvp_app2_BACKUP_PLATFORM_CHECKPOINT/` (extracted) | Mar 31, 2026 | No — code only (also contains a `.env.local`, not inspected for content). | Same as above — superseded by git history, which already covers this date. |
| `~/Downloads/ar_mvp_app2.zip` | Mar 4, 2026 | No — code only. | Same date as git's first commit; fully superseded. |
| `~/Downloads/AR_supabase_backup.zip` (the file you specifically named) | Apr 1, 2026 | **No — despite the name, this is a full code tree snapshot** (`ar_mvp_app2/` source, including a `.env.local`), not a database export of any kind. | **The most important finding of this audit:** the one file in this set whose name promises a Supabase (database) backup does not actually contain one. If this was ever being relied on as "the" database backup, it wasn't providing that protection. |

**Bottom line:**
- **Only one real database backup exists, anywhere, and it's from August.** Everything else reviewed is a code snapshot, and the project's own git history already does that job better (more commits, more granularity, going back further).
- **Nothing was deleted.** The 4 pure-code archives and the redundant encrypted zip are harmless to keep; they just don't carry independent recovery value for anything git doesn't already have. If disk space on the Desktop/Downloads ever becomes a concern, those are the safe candidates to clear first — but that's your call, not something this review acted on.
- Several of these archives contain a `.env.local` with real secrets from their respective dates — their contents were not read or printed (consistent with this project's standing rule never to print secrets). Worth knowing only insofar as any old archive is itself something to keep reasonably private, same as the current one.

---

## 2. Going forward: the backup procedure

### 2.1 One-time setup (your participation required — this step cannot be done for you)

Pulling real data out of the production database requires the database password, which is not, and should not be, something this process ever sees, types, or stores in a file it writes. You'll do this part directly:

1. Open the Supabase dashboard → your project → **Project Settings → Database → Connection string**. Choose **Session pooler** — normally **port 5432**, IPv4-compatible (works from any typical home/office network). This is distinct from "Transaction pooler" (normally port 6543, tuned for brief serverless connections, not a long-lived `pg_dump`) and "Direct connection" (IPv6-only) — use the exact host and port the dashboard shows for Session pooler specifically, since Supabase can vary the host per project/region.
2. Create a file at `~/.canary_backup_env` — **outside this git repo**, so it can never be committed — containing exactly:
   ```
   SUPABASE_DB_URL=postgresql://postgres.lzqlmzqjpztnzgriqyok:[YOUR-PASSWORD]@<session-pooler-host-from-dashboard>:5432/postgres
   BACKUP_ENCRYPTION_PASSPHRASE=[A LONG RANDOM PASSPHRASE YOU GENERATE — store it in a password manager]
   OFFSITE_SYNC_DIR=[OPTIONAL — see §2.4]
   ```
   Replace `[YOUR-PASSWORD]` with your actual database password (not the anon key, not the service-role key — the Postgres password itself, on that same page, with a reset option if you don't have it handy). The encryption passphrase is a *separate* secret you generate yourself — not your DB password — and if it's lost, encrypted backups cannot be decrypted, so store it somewhere durable.
3. Lock the file down: `chmod 600 ~/.canary_backup_env`
4. Run the backup once by hand to confirm it works:
   ```
   ./scripts/backup_supabase_db.sh
   ```
   You should see `Dump written`, `Verified`, `Encrypted copy`, and `Retention complete` lines, and a new `.dump` + `.dump.enc` pair under `~/Canary-DB-Backups/`.

### 2.2 What the script does (`scripts/backup_supabase_db.sh`)

Strictly in this order — **verification happens before anything else touches the backup set**, so a bad new dump can never trigger pruning of a good older one:

1. Reads the connection string, encryption passphrase, and optional offsite folder from `~/.canary_backup_env` only — never printed, never logged, never written anywhere else.
2. Runs `pg_dump --schema=public --format=custom --no-owner` (no `--no-privileges` — see the correction below). Scoped to `public` deliberately: this project uses only `public` (confirmed by grepping every migration for `auth.users`/`storage.`/`supabase.auth` references — none found).
3. **Verifies** the dump with `pg_restore --list` before trusting it — confirms it's a readable, non-trivial archive (a read-only check; never touches any database). If this fails, the script stops immediately: no encryption, no offsite copy, no pruning, and the bad file is left in place for inspection.
4. Only once verified: **encrypts** a copy with `openssl enc -aes-256-cbc -pbkdf2` using the passphrase from the env file, and — if `OFFSITE_SYNC_DIR` is configured — copies **only the encrypted file** to it (§2.4). The plaintext dump never leaves this machine.
5. Only then: applies retention (§2.3) to the plaintext, the encrypted copy, and the offsite copy together.
6. `chmod 600` on every file written, since these contain real production data including fields never exposed publicly (steward emails, outreach notes).

**Correction from the original draft — dropped `--no-privileges`:** the dump now captures `GRANT`/`REVOKE` statements too, not just schema and data. Supabase provisions the same role names (`anon`, `authenticated`, `service_role`, `postgres`) on every project, so a privilege grant referencing those names is portable to any other Supabase project and worth preserving for a faithful restore — see §3's empirical verification of exactly this.

**Correction, 2026-12-04 — a failed `pg_dump` leaves a stray file; fixed, not just noted:** direct testing (a deliberately broken connection string) showed a failed dump leaves a partial/empty file behind with default (non-`600`) permissions. Fixed with a trap that removes exactly that file the moment `pg_dump` itself fails, and nothing else — the trap is disabled again the instant `pg_dump` succeeds, so it can never reach for an already-good dump from a prior run. Re-verified after the fix: a simulated failure now leaves the backup count completely unchanged, and a normal run immediately afterward still succeeds end-to-end.

### 2.3 Retention — 7 daily, 4 weekly, 6 monthly, plus the August backup preserved separately

Classic grandfather-father-son rotation, replacing the original 30-day-flat design:
- The most recent **7 days** of dumps are always kept.
- Beyond that, the **4 most recent distinct weeks** each keep one dump (their oldest-in-window one).
- Beyond that, the **6 most recent distinct months** each keep one dump.
- Anything older than all of the above is pruned — plaintext and its `.dump.enc` counterpart together, and the matching file in the offsite folder if configured.

At steady state this holds at most 17 dump pairs, regardless of how long the schedule has been running — "avoids accumulating unnecessary copies" without losing the ability to reach back roughly six months.

**The August 24, 2026 historical backup is explicitly walled off from this rotation, not just coincidentally outside it:** it lives in `~/Desktop/Canary-Backup-2026-08-24/`, a different directory this script's `canary-db-*.dump` glob never matches, so rotation cannot reach it regardless. It was copied **once, by hand** (checksum-verified, original left completely untouched) into `~/Canary-DB-Backups/permanent/` — the script does **not** re-read or re-copy it on every run (see the TCC note in §2.5: the script must never touch Desktop, even to read, so this copy is deliberately a one-time, human action rather than automated).

**Verified, not just reasoned about:** the retention function was tested against 61 synthetic dump dates spanning September–December, confirmed to keep exactly 7 daily + 4 weekly + 2 monthly (only 2 of the possible 6 monthly slots were reachable within the synthetic window's ~2 months of history — the logic correctly fills up to 6 as more months accumulate), 48 correctly pruned, and the `.enc` counterpart removed alongside each pruned `.dump` in every case.

### 2.4 Encrypted off-machine backup, without adding a paid service

Every run encrypts a copy (AES-256, `openssl enc -pbkdf2`) with the passphrase in `~/.canary_backup_env`. Roundtrip (encrypt then decrypt back to a byte-identical file) was verified directly before relying on this. If `OFFSITE_SYNC_DIR` is set to a folder already watched by a sync service you already use for free — iCloud Drive (`~/Library/Mobile Documents/com~apple~CloudDocs`), Dropbox, Google Drive, whatever's already configured on this Mac — the script copies the **encrypted file only** into a `Canary-DB-Backups-Offsite/` subfolder there, which that service then carries off-machine on its own, within whatever free quota you already have. No new account, no new paid tier. Leaving `OFFSITE_SYNC_DIR` unset skips this entirely — the backup is still taken and encrypted, just local-only.

### 2.5 Making it recurring — installed and verified 2026-12-04

`scripts/com.canarycommons.dbbackup.plist` is a `launchd` job (macOS's scheduler — more reliable than `cron` for a laptop that sleeps) that runs the backup daily at 3:15am. **Installed and tested at your explicit request.**

**A real obstacle found and fixed during install, not just a procedural note:** the first attempt failed under `launchd` with `Operation not permitted`, even though the identical command succeeded every time run directly from Terminal. Root cause, confirmed by direct test: this repo lives under `~/Downloads`, and the original backup output went to `~/Desktop` — both are TCC-protected on modern macOS, and a process started by `launchd` does not inherit Terminal's standing permission to touch them. The standard fix is granting Full Disk Access to `/bin/bash`, which was deliberately **not** done here, by your explicit preference (least privilege). Instead:

- **The backup destination moved to `~/Canary-DB-Backups/`** — directly in your home folder, not under Desktop/Downloads/Documents, so no protected-folder access is needed at all.
- **The script that `launchd` actually runs is a deployed copy at `~/Canary-DB-Backups/backup_supabase_db.sh`** — not the canonical `scripts/backup_supabase_db.sh` in this repo. This is required, not cosmetic: `launchd` can't even *read* a file sitting inside `~/Downloads` (the repo's location) to execute it, regardless of what that file touches. The canonical script in the repo stays the source of truth for review and version history; the deployed copy is what actually runs.
- **Whenever `scripts/backup_supabase_db.sh` changes, re-deploy it**, or the scheduled job will silently keep running the old version:
  ```
  cp scripts/backup_supabase_db.sh ~/Canary-DB-Backups/backup_supabase_db.sh
  ```
- With both changes in place, the job was re-tested end-to-end — including a **deliberately simulated failure** (a broken connection string) to confirm a bad run leaves every existing backup file completely untouched and prunes nothing, and a **normal run immediately afterward** to confirm the fix didn't break the working path. Both passed.

No Full Disk Access, no new system permission, no change to this Mac's security posture — the fix was entirely about *where* things live, not what they're allowed to touch.

To install it yourself in the future (e.g., on a different machine), once the script is deployed to its target path:
```
cp scripts/com.canarycommons.dbbackup.plist ~/Library/LaunchAgents/com.canarycommons.dbbackup.plist
# Edit the copy: the ProgramArguments path must point at the deployed
# copy (e.g. ~/Canary-DB-Backups/backup_supabase_db.sh), not the repo.
launchctl load ~/Library/LaunchAgents/com.canarycommons.dbbackup.plist
```
To stop it: `launchctl unload ~/Library/LaunchAgents/com.canarycommons.dbbackup.plist`. To trigger it immediately instead of waiting for 3:15am (e.g. to test): `launchctl start com.canarycommons.dbbackup`.

**The off-machine limitation from the original draft is now addressed by §2.4** (the encrypted copy + `OFFSITE_SYNC_DIR`) rather than left as an open gap — set that up if off-machine protection matters to you, since the schedule in this section just runs the same script repeatedly.

### 2.6 Checking that backups are actually succeeding

Logs land at `~/Library/Logs/canary-db-backup.log` (plain text, not a protected folder — safe to open in any editor or `cat` it directly) every time the job runs, whether triggered by the 3:15am schedule or manually. A healthy run ends with `Retention complete.` and a file listing; a failed run ends with either a `pg_dump` error or `VERIFICATION FAILED`.

A quick health check, any time:
```
tail -20 ~/Library/Logs/canary-db-backup.log
ls -lt ~/Canary-DB-Backups/*.dump | head -3
```
The newest `.dump` file's timestamp should be within the last 24 hours (once the schedule has run at least once) and should have a `.dump.enc` counterpart of similar size sitting next to it. `launchctl list | grep canarycommons` shows `0` in the status column if the last run exited cleanly, or a nonzero code if it didn't.

If a run fails: nothing is pruned (§2.2's fix), so every previously-good backup is still exactly where it was — there's no urgency to fix it before the next scheduled attempt, though persistent failures are worth investigating via the log.

---

## 3. Restore procedure (manual, deliberately — not a one-click script)

Restoring is rare, high-stakes, and worth a deliberate human step rather than a script that could be run by accident.

**This procedure was verified end-to-end against disposable local databases — never production — on 2026-12-04**, using a representative schema (the actual Phase B migration applied to a synthetic source database, plus a synthetic RLS policy and representative grants) dumped with the real, current script and restored into a second, separate, fresh local database. The steps below are what that test confirmed necessary and sufficient, not a plan reasoned about in the abstract.

### 3.1 Restoring into a brand-new (e.g. disaster-recovery) Supabase project

```
# Step 1 — extensions FIRST, before pg_restore. This is required, not
# optional: --schema=public dumps do not include "CREATE EXTENSION
# postgis", and restoring the geography-typed columns without it
# present fails immediately ("type public.geography does not exist").
# Confirmed by direct test: the restore below failed on every
# postgis-dependent object until this step was added first.
psql "<new-project's-connection-string>" -c "CREATE EXTENSION IF NOT EXISTS postgis;"

# Step 2 — restore schema, data, AND privileges (the dump keeps GRANTs
# now — see §2.2's correction). --no-owner only; --no-privileges is
# deliberately NOT used here, unlike the original draft of this
# document.
pg_restore --no-owner --clean --if-exists \
  -d "<new-project's-connection-string>" \
  canary-db-YYYY-MM-DD_HHMMSS.dump
```

What this verified, concretely, against the local test:
- **Extensions:** `postgis` present and functional on the restored database once Step 1 runs first (confirmed via `\dx`). Without Step 1, restore fails on every `geography`-typed column and every object depending on one.
- **Row Level Security:** `ALTER TABLE listings ENABLE ROW LEVEL SECURITY` and the test policy were both captured in the dump and correctly re-created on restore (confirmed via `pg_policies`) — RLS policies are ordinary schema objects pg_dump always includes; nothing special was needed for this one.
- **Permissions/grants:** confirmed directly — after restore, `anon` was correctly still denied `SELECT` on `listings` (foundational fix #1 survives a restore intact) while `service_role` and the SQL functions' own grants came back correctly.
- **Function execution grants:** `get_active_listings_count()` (and by the same mechanism, every other `SECURITY DEFINER` function) was callable as `anon` immediately after restore, with no extra step — `EXECUTE` grants are ordinary privileges and came back with Step 2.
- One harmless, expected `pg_restore` error — `schema "public" already exists` — appears on every restore into a database that (like every fresh Postgres database) already has a `public` schema. This is not a sign of a problem; it's normal and can be ignored.

**After restoring**, you do *not* need to re-apply `supabase/migrations/` for anything the dump already reflects (a `pg_dump` captures current state, not migration history) — but do check `supabase/migrations/` for anything dated *after* the dump was taken and apply those by hand, since the dump can't contain changes made after it.

### 3.2 If restoring onto a non-empty database you still want to keep other data in

Don't use `--clean` — restore table-by-table instead (`pg_restore -t listings ...`) and reconcile conflicts manually. This is a genuinely more delicate operation; the clean-restore-into-a-fresh-project path above is the one to prefer whenever it's available. Extensions still need to be created first, same as §3.1.

### 3.3 Practicing this before you ever need it for real

Use a second, disposable local Postgres database, the same way the verification above did — never a second production project, and never production itself. A minimal local check:
```
createdb canary_restore_drill
psql canary_restore_drill -c "CREATE EXTENSION IF NOT EXISTS postgis;"
pg_restore --no-owner --clean --if-exists -d canary_restore_drill canary-db-YYYY-MM-DD_HHMMSS.dump
```
then spot-check a few known rows and `\dx`/`pg_policies` before dropping the drill database.

### 3.4 Actually practiced against the real production backup — 2026-12-04

Everything in §3.1 was re-verified against the **real, current production backup** (not a synthetic schema) — decrypted from the `.dump.enc` file to a throwaway temp location, restored into a disposable local database, checked, then the decrypted temp copy securely removed and the local database dropped. Production itself was never touched.

- **One additional, real finding specific to the actual production schema:** the real dump includes `ALTER DEFAULT PRIVILEGES ... FOR ROLE postgres` / `FOR ROLE supabase_admin` statements (Supabase's own platform-managed defaults) that reference roles named `postgres` and `supabase_admin`. Restoring into a genuine Supabase project is unaffected — those roles already exist there by platform default. Restoring into a bare local/non-Supabase Postgres instance (as this drill does) will show several additional "role does not exist" errors unless those two roles are created first (harmless, `NOLOGIN` roles, for drill purposes only — never create or rely on these in a real Supabase project, where they already exist correctly).
- **Data integrity:** row count matched the live production count exactly (608), a specific listing's content matched byte-for-byte what the live public API returned for the same id in the same session, and zero orphaned foreign keys between `listing_locations` and `listings`.
- **Permissions, as they actually exist in production today (pre-Phase-B):** `anon` holds the full historical 7-privilege grant on `listings` (matching the 2026-12-08 grants audit), RLS is enabled with a `Public read listings` and an `Allow public insert on listings` policy, and a functional check — actually running a query *as* `anon` against the restored database — confirmed `anon` can read all 608 active rows right now, exactly matching live production behavior. This is the correct, expected state for today, pre-Phase-B; the earlier §3.1 verification using a synthetic Phase-B-shaped schema is what exercises the *post-migration* permission state this backup doesn't yet reflect.

---

## 4. What this does and doesn't cover

- **Covers:** total loss of the Supabase project, accidental data deletion/corruption, a need to stand up a fresh environment from a known-good point.
- **Does not cover:** point-in-time recovery to an arbitrary moment (only to whenever the last dump ran — daily, once this is installed); anything that happened between the last dump and an incident (up to ~24 hours of data at daily cadence). Off-machine disaster recovery is now covered, optionally, by §2.4 — set `OFFSITE_SYNC_DIR` if that matters to you; it's off by default.
- **A meaningful, lower-effort alternative that remains fully available:** upgrading the Supabase project to a paid tier that includes managed point-in-time recovery removes most of the above limitations in one step. This document doesn't recommend that one way or the other — it's a cost/plan decision, not a technical one — but it's the honest comparison point for everything described here.
