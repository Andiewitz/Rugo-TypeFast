#!/usr/bin/env bash
# Prepare only the dedicated loopback lab. Run from the repository root.
set -euo pipefail
umask 077
out=${1:?directory for binaries and results}
mkdir -p "$out"
out=$(cd "$out" && pwd)
compose=(docker compose -f tests/scale/compose.yaml)
"${compose[@]}" up --wait --wait-timeout 120 -d
# Create the opt-in tables inside the containers, never through host URLs.
marker="CREATE TABLE IF NOT EXISTS rugo_disposable_capacity_lab(id INT PRIMARY KEY)"
"${compose[@]}" exec -T identity psql -U postgres -d scale_test -v ON_ERROR_STOP=1 -c "$marker"
"${compose[@]}" exec -T learning cockroach sql --insecure --execute "$marker"
export DATABASE_URL='postgres://postgres@127.0.0.1:15532/scale_test?sslmode=disable'
export LEARNING_DATABASE_URL='postgres://root@127.0.0.1:26557/defaultdb?sslmode=disable'
go -C services/user run ./cmd/migrate up
go -C services/user run ./cmd/learning-setup up
go -C services/user build -o "$out/api" ./cmd/api
go -C tests build -o "$out/proxy" ./scale
