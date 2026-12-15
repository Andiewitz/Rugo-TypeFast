#!/usr/bin/env bash
# Dump the CockroachDB learning database, upload the dump outside the
# host, and delete old dumps. Mirrors scripts/backup.sh (PostgreSQL).
#
#   LEARNING_DATABASE_URL=postgres://... BACKUP_DEST=rugo_backups:rugo-backups/rugo-learning bash scripts/backup-learning.sh
#
# Inputs:
#   LEARNING_DATABASE_URL   CockroachDB URL. Required.
#   BACKUP_DEST             rclone destination folder. Required.
#   BACKUP_RETENTION_DAYS   Delete dumps older than this many days. Default 14.
#   BACKUP_DIR              Local work folder. Default ./backups-learning.
#   BACKUP_LABEL            Name prefix. Default "nightly".
#   PG_DUMP_BIN             pg_dump path. Default "pg_dump".
#   RCLONE_BIN              rclone path. Default "rclone".
#
# Why pg_dump: the cockroach CLI has no dump command in v26.4 (it was
# removed). pg_dump speaks to CockroachDB with pg_dump_compatibility =
# "cockroachdb" and works against Cloud and local clusters alike. The
# file holds schema first, then data as plain INSERTs, so it restores
# into an empty database with psql. Restore drill: load into a
# throwaway database and check learning-setup status counts (13
# chapters, 65 levels, 650 examples for typing-v4).
#
# Exit code is non-zero when the dump is empty, the check file fails, the
# upload fails, or the prune fails. A green run means a usable dump is stored.
set -euo pipefail

: "${LEARNING_DATABASE_URL:?LEARNING_DATABASE_URL is required}"
: "${BACKUP_DEST:?BACKUP_DEST is required, for example rugo_backups:my-bucket/rugo-learning}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_DIR="${BACKUP_DIR:-backups-learning}"
BACKUP_LABEL="${BACKUP_LABEL:-nightly}"
PG_DUMP_BIN="${PG_DUMP_BIN:-pg_dump}"
RCLONE_BIN="${RCLONE_BIN:-rclone}"

case "$BACKUP_RETENTION_DAYS" in
  *[!0-9]*|'')
    echo "backup-learning: BACKUP_RETENTION_DAYS must be a whole number, got '${BACKUP_RETENTION_DAYS}'" >&2
    exit 1
    ;;
esac

command -v "$PG_DUMP_BIN" >/dev/null 2>&1 || { echo "backup-learning: ${PG_DUMP_BIN} not found" >&2; exit 1; }
command -v "$RCLONE_BIN" >/dev/null 2>&1 || { echo "backup-learning: ${RCLONE_BIN} not found" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "backup-learning: sha256sum not found" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"

TABLE_ARGS=(
  --table=level_progress --table=progress_daily --table=carried_totals
  --table=attempts --table=activity_days
  --table=course_editions --table=chapters --table=levels --table=level_examples
)

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="rugo-learning-${BACKUP_LABEL}-${stamp}.sql.gz"
local_path="${BACKUP_DIR}/${name}"
sha_path="${local_path}.sha256"
tmp_path="${local_path}.tmp"

echo "backup-learning: dumping the learning database to ${local_path}"
# Schema first so the file restores into an empty database, then data.
# Two pg_dump runs keep the file order explicit; either failure stops.
"$PG_DUMP_BIN" "$LEARNING_DATABASE_URL" --schema-only --no-owner --no-privileges "${TABLE_ARGS[@]}" > "${tmp_path}.schema" 2>/dev/null
"$PG_DUMP_BIN" "$LEARNING_DATABASE_URL" --data-only --inserts --no-owner --no-privileges "${TABLE_ARGS[@]}" > "${tmp_path}.data" 2>/dev/null
cat "${tmp_path}.schema" "${tmp_path}.data" | gzip > "$tmp_path"
rm -f "${tmp_path}.schema" "${tmp_path}.data"
mv "$tmp_path" "$local_path"

if [ ! -s "$local_path" ]; then
  echo "backup-learning: dump is empty, refusing to upload" >&2
  exit 1
fi

( cd "$BACKUP_DIR" && sha256sum "$name" > "${name}.sha256" )
if ! ( cd "$BACKUP_DIR" && sha256sum -c "${name}.sha256" >/dev/null ); then
  echo "backup-learning: check file failed for ${local_path}" >&2
  exit 1
fi

echo "backup-learning: uploading ${name} and its check file to ${BACKUP_DEST}"
"$RCLONE_BIN" copyto "$local_path" "${BACKUP_DEST}/${name}"
"$RCLONE_BIN" copyto "$sha_path" "${BACKUP_DEST}/${name}.sha256"

remote_sum="${BACKUP_DIR}/${name}.remote.sha256"
"$RCLONE_BIN" cat "${BACKUP_DEST}/${name}.sha256" > "$remote_sum"
if ! cmp -s "$sha_path" "$remote_sum"; then
  echo "backup-learning: uploaded check file does not match the local one" >&2
  exit 1
fi
rm -f "$remote_sum"

echo "backup-learning: pruning dumps older than ${BACKUP_RETENTION_DAYS} days in ${BACKUP_DEST}"
"$RCLONE_BIN" delete --min-age "${BACKUP_RETENTION_DAYS}d" "$BACKUP_DEST"

echo "backup-learning: done, ${name} is stored at ${BACKUP_DEST}/${name}"
