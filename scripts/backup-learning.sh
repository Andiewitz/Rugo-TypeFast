#!/usr/bin/env bash
# Back up the CockroachDB learning database with the native BACKUP
# statement, verify the stored backup, and delete old backups. Mirrors
# scripts/backup.sh (PostgreSQL) in purpose and failure behavior.
#
#   LEARNING_DATABASE_URL=postgres://... BACKUP_DEST=rugo_backups:my-bucket/rugo-learning bash scripts/backup-learning.sh
#
# Inputs:
#   LEARNING_DATABASE_URL   CockroachDB URL. Required.
#   BACKUP_DEST             rclone destination folder. Required. The
#                           bucket and folder here are also the BACKUP
#                           target, so dump and prune act on one place.
#   RCLONE_CONFIG_RUGO_BACKUPS_ACCESS_KEY_ID      Bucket key id.
#   RCLONE_CONFIG_RUGO_BACKUPS_SECRET_ACCESS_KEY  Bucket secret key.
#   RCLONE_CONFIG_RUGO_BACKUPS_ENDPOINT           Bucket endpoint.
#   RCLONE_CONFIG_RUGO_BACKUPS_REGION             Bucket region. Default auto.
#   BACKUP_RETENTION_DAYS   Delete backups older than this many days. Default 14.
#   PSQL_BIN                psql path. Default "psql".
#   RCLONE_BIN              rclone path. Default "rclone".
#
# Why native BACKUP: pg_dump reads catalog queries that CockroachDB
# Cloud v26.2 rejects (the pg_dump compatibility work landed in v26.3),
# and the cockroach dump command no longer exists. BACKUP writes SST
# files plus a backup manifest to the bucket; RESTORE reads them back.
# Each run writes one timestamped folder under BACKUP_DEST, then SHOW
# BACKUP confirms the newest backup lists the course tables. A green
# run means a restorable full backup is stored. Restore drill: RESTORE
# DATABASE <db> FROM LATEST IN '<s3 uri>' WITH new_db_name = '<scratch>'
# and check counts (13 chapters, 65 levels, 650 examples for typing-v4).
#
# Exit code is non-zero when the backup job fails, the stored backup
# does not verify, or the prune fails. Errors stay visible: a silent
# failure here hides missing backups until restore day.
set -euo pipefail

: "${LEARNING_DATABASE_URL:?LEARNING_DATABASE_URL is required}"
: "${BACKUP_DEST:?BACKUP_DEST is required, for example rugo_backups:my-bucket/rugo-learning}"
: "${RCLONE_CONFIG_RUGO_BACKUPS_ACCESS_KEY_ID:?bucket access key id is required}"
: "${RCLONE_CONFIG_RUGO_BACKUPS_SECRET_ACCESS_KEY:?bucket secret key is required}"
: "${RCLONE_CONFIG_RUGO_BACKUPS_ENDPOINT:?bucket endpoint is required}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
RCLONE_CONFIG_RUGO_BACKUPS_REGION="${RCLONE_CONFIG_RUGO_BACKUPS_REGION:-auto}"
PSQL_BIN="${PSQL_BIN:-psql}"
RCLONE_BIN="${RCLONE_BIN:-rclone}"

case "$BACKUP_RETENTION_DAYS" in
  *[!0-9]*|'')
    echo "backup-learning: BACKUP_RETENTION_DAYS must be a whole number, got '${BACKUP_RETENTION_DAYS}'" >&2
    exit 1
    ;;
esac

command -v "$PSQL_BIN" >/dev/null 2>&1 || { echo "backup-learning: ${PSQL_BIN} not found" >&2; exit 1; }
command -v "$RCLONE_BIN" >/dev/null 2>&1 || { echo "backup-learning: ${RCLONE_BIN} not found" >&2; exit 1; }
command -v python3 >/dev/null 2>&1 || { echo "backup-learning: python3 not found" >&2; exit 1; }

DB_URL="$LEARNING_DATABASE_URL"
DB_NAME="$(python3 -c 'import os, urllib.parse; print(urllib.parse.urlparse(os.environ["LEARNING_DATABASE_URL"]).path.lstrip("/") or "defaultdb")')"
export DB_URL DB_NAME

# pg_dump-era containers have no ~/.postgresql/root.crt. PostgreSQL 18
# clients trust the system roots when the URL asks for them, which
# CockroachDB Cloud certificates chain to. verify-full is the Cloud
# default; sslmode=require matches it for this purpose.
if python3 -c 'import os, sys, urllib.parse; q = urllib.parse.parse_qs(urllib.parse.urlparse(os.environ["LEARNING_DATABASE_URL"]).query); sys.exit(0 if (q.get("sslmode", [""])[0] in ("require", "verify-full", "verify-ca") and "sslrootcert" not in q) else 1)'; then
  DB_URL="$(python3 -c 'import os; u = os.environ["DB_URL"]; print(u + ("&" if "?" in u else "?") + "sslrootcert=system")')"
  export DB_URL
fi

# Build the s3 URI from BACKUP_DEST (remote:bucket/folder). Secrets stay
# in the URI only; nothing here prints it.
BACKUP_URI_PREFIX="$(python3 -c '
import os, urllib.parse
dest = os.environ["BACKUP_DEST"]
path = dest.split(":", 1)[1] if ":" in dest else dest
path = path.strip("/")
q = {
    "AWS_ACCESS_KEY_ID": os.environ["RCLONE_CONFIG_RUGO_BACKUPS_ACCESS_KEY_ID"],
    "AWS_SECRET_ACCESS_KEY": os.environ["RCLONE_CONFIG_RUGO_BACKUPS_SECRET_ACCESS_KEY"],
    "AWS_ENDPOINT": os.environ["RCLONE_CONFIG_RUGO_BACKUPS_ENDPOINT"],
    "AWS_REGION": os.environ.get("RCLONE_CONFIG_RUGO_BACKUPS_REGION") or "auto",
}
print("s3://" + path + "?" + urllib.parse.urlencode(q))
')"
export BACKUP_URI_PREFIX

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
backup_uri="${BACKUP_URI_PREFIX%%\?*}"
backup_uri="${backup_uri%/}/rugo-learning-nightly-${stamp}"
# Reattach the query part to the timestamped folder.
backup_uri="${backup_uri}?${BACKUP_URI_PREFIX#*\?}"
export BACKUP_URI="$backup_uri"

echo "backup-learning: backing up database ${DB_NAME} with native BACKUP"
job_line="$("$PSQL_BIN" "$DB_URL" -v ON_ERROR_STOP=1 -At -c "BACKUP DATABASE ${DB_NAME} INTO '${BACKUP_URI}' AS OF SYSTEM TIME '-10s';")"
job_id="$(printf '%s\n' "$job_line" | grep -E '^[0-9]+\|' | head -1 | cut -d'|' -f1)"
job_state="$(printf '%s\n' "$job_line" | grep -E '^[0-9]+\|' | head -1 | cut -d'|' -f2)"
if [ -z "$job_id" ] || [ "$job_state" != "succeeded" ]; then
  echo "backup-learning: backup job did not succeed (id=${job_id:-none} state=${job_state:-unknown})" >&2
  printf '%s\n' "$job_line" | sed -E 's#s3://[^ ]+#<uri-hidden>#g' >&2
  exit 1
fi
echo "backup-learning: backup job ${job_id} succeeded"

echo "backup-learning: verifying the stored backup lists the course tables"
verify_out="$("$PSQL_BIN" "$DB_URL" -At -c "SHOW BACKUP LATEST IN '${BACKUP_URI%%\?*}?${BACKUP_URI#*\?}';")"
for table in course_editions chapters levels level_examples level_progress progress_daily carried_totals attempts activity_days; do
  if ! printf '%s\n' "$verify_out" | grep -Eq "\\|${table}\\|table\\|"; then
    echo "backup-learning: stored backup does not list table ${table}" >&2
    exit 1
  fi
done
echo "backup-learning: stored backup verified"

echo "backup-learning: pruning backups older than ${BACKUP_RETENTION_DAYS} days in ${BACKUP_DEST}"
"$RCLONE_BIN" delete --min-age "${BACKUP_RETENTION_DAYS}d" "$BACKUP_DEST"

echo "backup-learning: done, backup ${stamp} is stored under ${BACKUP_DEST}"
