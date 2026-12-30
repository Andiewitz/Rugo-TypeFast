#!/usr/bin/env bash
# No host port, caller database URL or existing container is used.
set -euo pipefail
cd "$(dirname "$0")/../.."
cid=$(docker run --detach --network none cockroachdb/cockroach:v26.4.2 \
  start-single-node --insecure --store=type=mem,size=1GiB --cache=128MiB --max-sql-memory=128MiB)
trap 'docker rm -f "$cid" >/dev/null' EXIT
sql() {
  docker exec -i "$cid" ./cockroach sql --insecure --format=tsv --set=errexit=true "$@"
}
until sql -e 'SELECT 1' >/dev/null 2>&1; do
  if (( SECONDS >= 90 )); then docker logs "$cid"; exit 1; fi
  sleep 2
done
sed '/^-- +goose Down/,$d' services/user/internal/storage/cockroach/migrations/0002_progress.sql | sql
sql <<'SQL'
INSERT INTO attempts (user_id, completion_id, edition_id, level_key, stars, wpm, seconds)
SELECT gen_random_uuid(), gen_random_uuid(), 'typing-v4', 'c1l1', 3, 50, 20
FROM generate_series(1, 1024);
CREATE TABLE expected AS SELECT * FROM attempts;
SQL
verify() {
  # Replaying the same IDs must still be a no-op across either index rewrite.
  sql -e 'INSERT INTO attempts SELECT * FROM expected ON CONFLICT (user_id, completion_id) DO NOTHING;'
  [[ $(sql -e 'SELECT count(*) FROM attempts;' | tail -1) == 1024 ]]
  [[ $(sql -e 'SELECT count(*) FROM (SELECT * FROM expected EXCEPT SELECT * FROM attempts);' | tail -1) == 0 ]]
}
sql <infra/cockroach/shard-attempts.sql
[[ $(sql -e 'SELECT count(*) FROM [SHOW RANGES FROM TABLE attempts];' | tail -1) -ge 8 ]]
verify
sql <infra/cockroach/unshard-attempts.sql
[[ $(sql -e "SELECT column_name FROM [SHOW INDEX FROM attempts] WHERE seq_in_index=1;" | tail -1) == user_id ]]
verify
echo 'Shard, replay and reverse checks passed.'
