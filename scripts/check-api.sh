#!/usr/bin/env bash
# Verify the live deployment, including the revision, before reporting success.
set -euo pipefail

base=${1:?provide the API URL}
revision=${2:?provide the expected Git commit}
deadline=$((SECONDS + 180))
while true; do
  live=$(curl -fsS --max-time 5 -o /dev/null -w '%{http_code} %header{x-rugo-revision}' "$base/healthz") || live=unreachable
  if [[ "$live" == "200 $revision" ]]; then
    if curl -fsS --max-time 5 "$base/readyz" -w '\n%{http_code}' | jq -es '.[0].status == "ready" and .[1] == 200' >/dev/null; then
      echo "API $revision is ready."
      exit 0
    fi
    echo "Revision $revision is live, waiting for the database."
  else
    echo "Waiting for API $revision. Current revision is ${live:-unknown}."
  fi
  if (( SECONDS >= deadline )); then
    echo "::error::API $revision did not become ready within three minutes."
    exit 1
  fi
  sleep 5
done
