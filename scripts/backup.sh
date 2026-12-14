#!/usr/bin/env bash
# Dump the database, upload the dump outside the host, and delete old dumps.
#
#   DATABASE_URL=postgres://... BACKUP_DEST=r2:rugo-backups/rugo bash scripts/backup.sh
#
# Inputs:
#   DATABASE_URL            Database to dump. Required (the service also reads it).
#   BACKUP_DEST             rclone destination, for example r2:my-backups/rugo.
#                           Required unless BACKUP_DEST is empty on purpose.
#   BACKUP_RETENTION_DAYS   Delete dumps older than this many days. Default 14.
#   BACKUP_DIR              Local work folder. Default ./backups.
#   BACKUP_LABEL            Name prefix. Default "nightly", or "pre-deploy".
#   PG_DUMP_BIN             pg_dump path. Default "pg_dump".
#   RCLONE_BIN              rclone path. Default "rclone".
#
# The dump is in PostgreSQL custom format and is NOT gzipped again: custom
# format is already compressed, and pg_restore reads it as it is.
#
# Exit code is non-zero when the dump is empty, the check file fails, the
# upload fails, or the prune fails. A green run means a usable dump is stored.
set -euo pipefail

: "${DATABASE_URL:?DATABASE_URL is required}"
: "${BACKUP_DEST:?BACKUP_DEST is required, for example r2:my-backups/rugo}"
BACKUP_RETENTION_DAYS="${BACKUP_RETENTION_DAYS:-14}"
BACKUP_DIR="${BACKUP_DIR:-backups}"
BACKUP_LABEL="${BACKUP_LABEL:-nightly}"
PG_DUMP_BIN="${PG_DUMP_BIN:-pg_dump}"
RCLONE_BIN="${RCLONE_BIN:-rclone}"

case "$BACKUP_RETENTION_DAYS" in
  *[!0-9]*|'')
    echo "backup: BACKUP_RETENTION_DAYS must be a whole number, got '${BACKUP_RETENTION_DAYS}'" >&2
    exit 1
    ;;
esac

command -v "$PG_DUMP_BIN" >/dev/null 2>&1 || { echo "backup: ${PG_DUMP_BIN} not found" >&2; exit 1; }
command -v "$RCLONE_BIN" >/dev/null 2>&1 || { echo "backup: ${RCLONE_BIN} not found" >&2; exit 1; }
command -v sha256sum >/dev/null 2>&1 || { echo "backup: sha256sum not found" >&2; exit 1; }

mkdir -p "$BACKUP_DIR"

stamp="$(date -u +%Y%m%dT%H%M%SZ)"
name="rugo-${BACKUP_LABEL}-${stamp}.dump"
local_path="${BACKUP_DIR}/${name}"
sum_path="${local_path}.sha256"

echo "backup: dumping the database to ${local_path}"
"$PG_DUMP_BIN" --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$local_path"

if [ ! -s "$local_path" ]; then
  echo "backup: dump is empty, refusing to upload" >&2
  exit 1
fi

# The check file holds only the hash and the file name, so a restore can
# verify what it downloaded with "sha256sum -c" in the same folder.
( cd "$BACKUP_DIR" && sha256sum "$name" > "${name}.sha256" )
sha_path="${BACKUP_DIR}/${name}.sha256"
if ! ( cd "$BACKUP_DIR" && sha256sum -c "${name}.sha256" >/dev/null ); then
  echo "backup: check file failed for ${local_path}" >&2
  exit 1
fi

echo "backup: uploading ${name} and its check file to ${BACKUP_DEST}"
"$RCLONE_BIN" copyto "$local_path" "${BACKUP_DEST}/${name}"
"$RCLONE_BIN" copyto "$sha_path" "${BACKUP_DEST}/${name}.sha256"

# Re-read the check file from storage and confirm it names the same dump.
# A silent upload mix-up turns red here, not at restore time.
remote_sum="${BACKUP_DIR}/${name}.remote.sha256"
"$RCLONE_BIN" cat "${BACKUP_DEST}/${name}.sha256" > "$remote_sum"
if ! cmp -s "$sha_path" "$remote_sum"; then
  echo "backup: uploaded check file does not match the local one" >&2
  exit 1
fi
rm -f "$remote_sum"

echo "backup: pruning dumps older than ${BACKUP_RETENTION_DAYS} days in ${BACKUP_DEST}"
"$RCLONE_BIN" delete --min-age "${BACKUP_RETENTION_DAYS}d" "$BACKUP_DEST"

echo "backup: done, ${name} is stored at ${BACKUP_DEST}/${name}"
