#!/bin/bash
# Canary Commons — Supabase database backup.
#
# Supabase's Free plan provides no automatic backups at all, so this
# script is the entire backup story for the production database until
# a paid plan changes that. See docs/DATABASE_BACKUP_RECOVERY.md for
# the full procedure (restore steps, retention policy, rationale).
#
# What this does, every run, strictly in this order — verification
# happens BEFORE pruning anything, so a bad new dump can never cause a
# good older one to be deleted:
#   1. Reads the DB connection string and encryption passphrase from an
#      env file OUTSIDE this repo (never committed, never typed into
#      chat) — see "Setup" below.
#   2. Runs `pg_dump` (--schema=public — this project never uses
#      Supabase's auth/storage schemas; confirmed by grepping every
#      migration for auth.users/storage./supabase.auth references, none
#      found. Privileges ARE included — Supabase provisions the same
#      role names, anon/authenticated/service_role/postgres, on every
#      project, so GRANT statements referencing them are portable and
#      worth keeping for a faithful restore; only object OWNERSHIP is
#      stripped with --no-owner, since that can safely default to
#      whoever runs the restore).
#   3. Verifies the dump is a readable, non-empty archive
#      (`pg_restore --list`) before trusting it as "the backup."
#   4. Only if verification passed: encrypts a copy with the passphrase
#      from the env file (AES-256, via openssl) and, if an off-machine
#      synced folder is configured, copies ONLY the encrypted file
#      there — the plaintext dump never leaves this machine.
#   5. Only then: applies retention (7 daily + 4 weekly + 6 monthly —
#      see the function below) to both the plaintext and encrypted
#      copies, and to the offsite copy if configured.
#
# The backup root is deliberately $HOME/Canary-DB-Backups — NOT under
# Desktop, Downloads, or Documents. Those are TCC-protected on modern
# macOS: a process launched by `launchd` (unlike one run interactively
# from Terminal, which already holds standing permission) does not
# inherit access to them, and fails with "Operation not permitted" —
# confirmed by direct test (the exact same command succeeded run
# directly from Terminal, then failed under launchd, when the backup
# root was still under Desktop). Moving the destination here, instead
# of granting Full Disk Access to /bin/bash, keeps this scheduled job
# running with no elevated system permission at all.
#
# The August 2026 historical backup
# (~/Desktop/Canary-Backup-2026-08-24/canary-database-2026-08-24.dump)
# was copied ONCE, by hand, into this backup root's permanent/
# subfolder (checksum-verified, original left untouched on Desktop) —
# it is NOT re-read or re-copied by this script on every run, exactly
# because that source path is on Desktop and this script must never
# touch Desktop/Downloads/Documents, even to read, for the reason
# above. If that mirrored copy is ever lost, redo the one-time copy
# by hand from Terminal (interactive — not from a launchd-run
# context):
#   cp ~/Desktop/Canary-Backup-2026-08-24/canary-database-2026-08-24.dump \
#      ~/Canary-DB-Backups/permanent/canary-database-2026-08-24.dump
#
# ───────────────────────────── Setup (one-time, by you) ─────────────────────────────
# 1. Get your DB connection string from the Supabase dashboard:
#      Project Settings → Database → Connection string → URI
#      Choose "Session pooler" — normally port 5432, IPv4-compatible
#      (works from any typical home/office network). This is distinct
#      from "Transaction pooler" (normally port 6543, tuned for brief
#      serverless connections) and "Direct connection" (IPv6-only) —
#      use the exact host/port the dashboard shows for Session pooler.
# 2. Create ~/.canary_backup_env (OUTSIDE this git repo) containing:
#      SUPABASE_DB_URL=postgresql://postgres.lzqlmzqjpztnzgriqyok:[YOUR-PASSWORD]@<session-pooler-host-from-dashboard>:5432/postgres
#      BACKUP_ENCRYPTION_PASSPHRASE=[A LONG RANDOM PASSPHRASE YOU GENERATE AND STORE SAFELY]
#      OFFSITE_SYNC_DIR=[OPTIONAL — a folder already synced off-machine
#        by a service you already use for free, e.g. iCloud Drive at
#        "$HOME/Library/Mobile Documents/com~apple~CloudDocs" or a
#        Dropbox/Google Drive folder. Leave unset to skip offsite
#        copying entirely — no paid service is introduced either way.]
#    Replace [YOUR-PASSWORD] with your actual database password (not
#    the anon key, not the service-role key — the Postgres password
#    itself, shown/resettable on that same Database settings page).
#    The encryption passphrase is separate from the DB password — pick
#    a new, long, random one and store it somewhere durable (a password
#    manager): if it's lost, the encrypted copies cannot be decrypted.
# 3. chmod 600 ~/.canary_backup_env
# 4. Run this script once by hand to confirm it works: ./scripts/backup_supabase_db.sh
#
# This file is never read, printed, or transmitted by anything other
# than this script, pg_dump, and openssl.
# ───────────────────────────────────────────────────────────────────────────────────

set -euo pipefail

ENV_FILE="$HOME/.canary_backup_env"
BACKUP_DIR="$HOME/Canary-DB-Backups"
PERMANENT_DIR="$BACKUP_DIR/permanent"

KEEP_DAILY=7
KEEP_WEEKLY=4
KEEP_MONTHLY=6

if [ ! -f "$ENV_FILE" ]; then
  echo "Missing $ENV_FILE — see the Setup comment at the top of this script." >&2
  exit 1
fi

# shellcheck disable=SC1090
source "$ENV_FILE"
# `source` only sets shell variables, not environment variables — but
# `openssl ... -pass env:VARNAME` reads from the actual process
# environment, not shell variables. Without this export, encryption
# fails with "No environment variable BACKUP_ENCRYPTION_PASSPHRASE"
# even though the file was read correctly. Found by direct test.
export BACKUP_ENCRYPTION_PASSPHRASE

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "SUPABASE_DB_URL is not set in $ENV_FILE." >&2
  exit 1
fi
if [ -z "${BACKUP_ENCRYPTION_PASSPHRASE:-}" ]; then
  echo "BACKUP_ENCRYPTION_PASSPHRASE is not set in $ENV_FILE." >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR" "$PERMANENT_DIR"
chmod 700 "$BACKUP_DIR" "$PERMANENT_DIR"

STAMP="$(date +%Y-%m-%d_%H%M%S)"
DUMP_FILE="$BACKUP_DIR/canary-db-$STAMP.dump"

echo "Starting backup to $DUMP_FILE ..."
# A failed pg_dump (bad connection, interrupted run, etc.) leaves a
# partial or empty file with default, non-600 permissions sitting in
# the backup directory — confirmed by direct test. This trap removes
# exactly that file if pg_dump itself fails, and is disabled the
# moment pg_dump succeeds, so it can never touch an already-good dump
# or anything from a previous run.
trap 'rm -f "$DUMP_FILE"; echo "pg_dump failed — partial file removed, nothing else touched." >&2' ERR
pg_dump "$SUPABASE_DB_URL" \
  --schema=public \
  --format=custom \
  --no-owner \
  --file="$DUMP_FILE"
trap - ERR

chmod 600 "$DUMP_FILE"
echo "Dump written: $DUMP_FILE ($(du -h "$DUMP_FILE" | cut -f1))"

# ── Verify BEFORE anything else happens, including retention. A dump
# that fails this check is left in place for inspection, untouched by
# encryption, offsite copying, or pruning — and the script stops here,
# so no older, genuinely good backup is ever pruned on the strength of
# a bad new one. --list only reads the archive's table of contents; it
# never touches any database. ──
echo "Verifying dump integrity (pg_restore --list)..."
TOC_LINES=$(pg_restore --list "$DUMP_FILE" | wc -l | tr -d ' ')
if [ "$TOC_LINES" -lt 10 ]; then
  echo "VERIFICATION FAILED: $DUMP_FILE has an implausibly small table of contents ($TOC_LINES lines). Not encrypting, not copying offsite, not pruning anything. Investigate before relying on this backup." >&2
  exit 1
fi
echo "Verified: $TOC_LINES table-of-contents entries."

# ── Encrypt (only reached after verification passes). ──
ENC_FILE="$DUMP_FILE.enc"
openssl enc -aes-256-cbc -pbkdf2 -salt \
  -in "$DUMP_FILE" -out "$ENC_FILE" \
  -pass env:BACKUP_ENCRYPTION_PASSPHRASE
chmod 600 "$ENC_FILE"
echo "Encrypted copy: $ENC_FILE"

# ── Optional off-machine copy — the encrypted file only, never the
# plaintext dump. No paid service: this just copies into a folder a
# free sync service (iCloud Drive, Dropbox, Google Drive, etc.) you've
# already set up is watching. ──
if [ -n "${OFFSITE_SYNC_DIR:-}" ] && [ -d "$OFFSITE_SYNC_DIR" ]; then
  mkdir -p "$OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite"
  cp "$ENC_FILE" "$OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite/"
  chmod 600 "$OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite/$(basename "$ENC_FILE")"
  echo "Copied encrypted backup to offsite sync folder: $OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite/"
elif [ -n "${OFFSITE_SYNC_DIR:-}" ]; then
  echo "OFFSITE_SYNC_DIR is set to '$OFFSITE_SYNC_DIR' but that folder doesn't exist — skipping offsite copy this run." >&2
fi

# ── Retention: 7 daily + 4 weekly + 6 monthly (grandfather-father-son).
# Walks newest-to-oldest so the KEPT weekly/monthly slots are always
# the most recent ones, not the oldest. Applied identically to the
# plaintext dump, its encrypted copy, and the offsite copy if any. ──
echo "Applying retention policy (7 daily / 4 weekly / 6 monthly)..."

classify_and_prune() {
  local dir="$1"
  local weekly_count=0
  local monthly_count=0
  local weeks_seen=""
  local months_seen=""

  for f in $(ls -1 "$dir"/canary-db-*.dump 2>/dev/null | sort -r); do
    base="$(basename "$f")"
    file_date="${base#canary-db-}"
    file_date="${file_date%%_*}"
    file_month="${file_date:0:7}"
    file_week="$(date -j -f "%Y-%m-%d" "$file_date" "+%G-W%V" 2>/dev/null || echo "unknown")"
    age_days=$(( ( $(date +%s) - $(date -j -f "%Y-%m-%d" "$file_date" +%s 2>/dev/null || echo 0) ) / 86400 ))

    keep="no"
    if [ "$age_days" -lt "$KEEP_DAILY" ]; then
      keep="yes (daily)"
    elif [[ " $weeks_seen " != *" $file_week "* ]] && [ "$weekly_count" -lt "$KEEP_WEEKLY" ]; then
      keep="yes (weekly)"
      weekly_count=$((weekly_count + 1))
      weeks_seen="$weeks_seen $file_week"
    elif [[ " $months_seen " != *" $file_month "* ]] && [ "$monthly_count" -lt "$KEEP_MONTHLY" ]; then
      keep="yes (monthly)"
      monthly_count=$((monthly_count + 1))
      months_seen="$months_seen $file_month"
    fi

    if [ "$keep" = "no" ]; then
      echo "  Pruning $base and its .enc counterpart (age ${age_days}d, outside 7 daily / 4 weekly / 6 monthly)"
      rm -f "$dir/$base" "$dir/$base.enc"
    fi
  done
}

classify_and_prune "$BACKUP_DIR"
if [ -n "${OFFSITE_SYNC_DIR:-}" ] && [ -d "$OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite" ]; then
  # Offsite dir only ever holds .enc files — prune by the same
  # surviving-basename set already decided above for BACKUP_DIR.
  for f in "$OFFSITE_SYNC_DIR/Canary-DB-Backups-Offsite"/canary-db-*.dump.enc; do
    [ -e "$f" ] || continue
    plain_name="$(basename "${f%.enc}")"
    if [ ! -f "$BACKUP_DIR/$plain_name" ]; then
      rm -f "$f"
    fi
  done
fi

echo "Retention complete. Current backups:"
ls -lh "$BACKUP_DIR"/canary-db-*.dump 2>/dev/null
echo "Permanent (never rotated):"
ls -lh "$PERMANENT_DIR" 2>/dev/null
