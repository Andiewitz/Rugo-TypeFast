#!/usr/bin/env bash
# Run from the repo root after bringing up tests/scale/compose.yaml.
set -euo pipefail
umask 077
out=${1:?output directory}
n=${2:?replicas}
learners=${3:?learners}
[[ "$n" =~ ^(1|2|4)$ && "$learners" =~ ^[1-9][0-9]*$ ]] || exit 2
expected=
scenario=tests/k6/gameplay.k6.js
duration=${SECONDS_RUN:-180}
warmup=${WARMUP:-30}
if [[ -n ${CYCLES_PER_SECOND:-} ]]; then
  [[ $CYCLES_PER_SECOND =~ ^[1-9][0-9]{0,3}$ && $duration =~ ^[1-9][0-9]{0,3}$ && $warmup =~ ^(0|[1-9][0-9]{0,3})$ ]] || exit 2
  (( CYCLES_PER_SECOND <= 1000 && learners == 30*CYCLES_PER_SECOND && duration >= 3 && warmup+duration <= 1800 )) || exit 2
  if [[ -n ${FIXED_WORKERS:-} ]]; then
    [[ $FIXED_WORKERS =~ ^[1-9][0-9]{1,2}$ ]] && (( FIXED_WORKERS >= 32 && FIXED_WORKERS <= 384 )) || exit 2
  fi
  expected=$(( CYCLES_PER_SECOND*(warmup+duration) ))
  scenario=tests/k6/fixed.k6.js
fi
mkdir -p "$out"
out=$(cd "$out" && pwd)
pids=()
# Refuse overlapping runs before preparing data or issuing sessions.
exec 9>"${XDG_RUNTIME_DIR:-/tmp}/rugo-capacity-$UID.lock"
flock -n 9 || { echo 'Capacity lab already running' >&2; exit 2; }
cleanup() {
  for pid in "${pids[@]}"; do kill "$pid" 2>/dev/null || true; done
  wait || true
  rm -f "$fixtures"
}
fixtures=$(mktemp "$out"/fixtures.XXXXXX)
trap cleanup EXIT
trap 'exit 130' INT TERM
export APP_ENV=test TRUST_PROXY=true TRUSTED_PROXIES=127.0.0.1/32 RAILWAY_REQUEST_IP=false
export DATABASE_URL='postgres://postgres@127.0.0.1:15532/scale_test?sslmode=disable'
export LEARNING_DATABASE_URL='postgres://root@127.0.0.1:26557/defaultdb?sslmode=disable'
export REDIS_URL='redis://127.0.0.1:16389/0'
export LOG_LEVEL=error MAILER=log AUTO_MIGRATE=false LEARNING_AUTO_MIGRATE=false
JWT_PRIVATE_KEY=$(openssl rand -base64 32)
OUTBOX_ENCRYPTION_KEY=$(openssl rand -base64 32)
export JWT_PRIVATE_KEY OUTBOX_ENCRYPTION_KEY
export REPLICA_COUNT=$n POSTGRES_MAX_CONNS=$((12/n)) LEARNING_MAX_CONNS=$((12/n))
if [[ ${LAB_LAYOUT:-default} == monolith ]]; then
  [[ $n == 2 ]] || { echo "The monolith comparison requires two processes" >&2; exit 2; }
  export REPLICA_COUNT=7 POSTGRES_MAX_CONNS=2 LEARNING_MAX_CONNS=2
fi
export RATE_LIMIT_ENABLED=true RATE_LIMIT_BACKEND=redis REVOCATION_BUS=redis
export COOKIE_SECURE=false ACCESS_TOKEN_TTL=1h
ready(){
  for ((i=0; i<300; i++)); do
    kill -0 "$1" || { cat "$3"; return 1; }
    if curl --max-time 1 -fsS "http://127.0.0.1:$2/readyz" >/dev/null 2>&1; then return; fi
    sleep .2
  done
  return 1
}
"${PROXY_BIN:?}" -learners "$learners" -replicas "$n" >"$fixtures" 2>"$out/proxy.log" &
pids+=($!)
ready "$!" 15800 "$out/proxy.log"
for ((j=1; j<=n; j++)); do
  METRICS_ADDR=127.0.0.1:$((15900+j)) "${API_BIN:?}" -addr "127.0.0.1:$((15800+j))" >"$out/api-$j.log" 2>&1 &
  pids+=($!)
  ready "$!" "$((15800+j))" "$out/api-$j.log"
done
status=0
k6 run -q --no-usage-report -e LEAGUE_VIEW="${LEAGUE_VIEW:-board}" -e FIXTURES="$fixtures" -e SECONDS_RUN="$duration" -e WARMUP="$warmup" \
  -e FIXED_WORKERS="${FIXED_WORKERS:-}" -e CYCLES_PER_SECOND="${CYCLES_PER_SECOND:-}" "$scenario" >"$out/result.tmp" 2>"$out/k6.log" &
generator=$!
pids+=($generator)
while kill -0 "$generator" 2>/dev/null; do
  ps -o comm,pid,pcpu,rss,etimes -p "$(IFS=,; echo "${pids[*]}")" >>"$out/resources.log" || true
  sleep 3
done
wait "$generator" || status=$?
for ((j=1; j<=n; j++)); do
  curl -fsS "http://127.0.0.1:$((15900+j))/metrics" >"$out/metrics-$j.txt"
done
if [[ $status == 0 || $status == 99 ]]; then
  if [[ -n ${expected:-} ]]; then
    verification=0
    "$PROXY_BIN" -learners "$learners" -replicas "$n" -verify "$expected" >"$out/ledger.json" || verification=$?
    if [[ $verification != 0 ]]; then
      [[ $verification == 99 ]] || exit "$verification"
      status=99
    fi
  fi
  mv "$out/result.tmp" "$out/result.json"
  cat "$out/result.json"
fi
exit "$status"
