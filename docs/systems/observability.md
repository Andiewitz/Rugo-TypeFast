# Observability

- Location: `services/observability`
- Runtime: Docker Compose, profile `observability`
- Stack: Prometheus 3.15, Grafana 13, Loki 3.7, Promtail 3.6

## What it is for

Metrics, logs, and dashboards for the services. Users never see this stack; it is where you go when something looks wrong.

> Promtail reached end of life on March 2, 2026. This stack pins the last release, 3.6.11. When it needs replacing, move log collection to Grafana Alloy.

## Start it

```bash
docker compose --profile observability up -d
```

| Component | Endpoint |
| --- | --- |
| Grafana | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| Loki | http://localhost:3100 |
| Dashboard folder | `Rugo` |
| Metrics | user service `http://localhost:9091/metrics` |

Every port binds to `127.0.0.1`, so none of this is reachable from another machine.

## How the three pieces fit

1. The user service counts things and exposes them at `/metrics` on its own listener.
2. Prometheus scrapes that endpoint every 15 seconds and stores the series.
3. Grafana reads Prometheus for graphs and Loki for log lines.

## Horizontal scaling dashboard

Prometheus discovers addresses for the Compose `user` service every 15 seconds. Give each API process a distinct scrape target in other environments. Keep metrics on a private listener. The Horizontal scaling dashboard charts throughput, p50/p95/p99 latency, throttling, course loads, league pages, database pool usage, transaction retries, process resources and email delivery. Outbox counts come from shared storage, so aggregate those gauges by maximum across replicas.

`RugoRateLimiterDegraded` fires on fallback decisions observed over two minutes. Pool usage above 90% or expired mail claims lasting two minutes have separate alerts. Inspect Prometheus Alerts locally. External notifications require an Alertmanager destination, which the repository leaves empty.

## Logs and errors

The service tells users little and tells operators everything.

- HTTP problem responses never include stack traces.
- Panics and unexpected failures are logged with a `stack_trace` field.
- Every log line carries `service` and `version`. Lines emitted while handling a request also carry that request's ID (`request_id`), including service-layer logs, so one failed request can be traced end to end. The running build is also exposed as `rugo_user_build_info{version}` on the metrics listener.
- Prometheus shows how often errors happen; Loki holds the detail.
- Failures that used to be log-only have counters, all present at zero after startup (Stage 5, I7 first half): `rugo_user_audit_write_failed_total` (a best-effort audit write failed; the request still succeeded), `rugo_user_outbox_dead_total` (a message was retired as dead), `rugo_user_email_delivery_failed_total` (a send failed and will be retried), `rugo_user_revocation_refresh_failed_total` (a snapshot reload failed; the previous snapshot is kept), and `rugo_user_retention_deleted_total{table}` (rows the sweeper removed; a failed table sweep adds nothing, because the counter counts deletions only). Alert thresholds for these belong to Stage 7's external checker.
- The external checker (Stage 7) runs `.github/workflows/healthcheck.yml` on a five-minute cron from GitHub Actions. It probes `/healthz` and `/readyz`; one failure is logged, a second failure about a minute later posts an alert and turns the run red. The alert kind tells the two outage shapes apart: `process down` (both probes fail) versus `database unavailable` (`/readyz` fails while `/healthz` still answers). The destination is the generic `ALERT_WEBHOOK_URL` repository secret, which accepts a JSON POST. Until the owner sets it, a confirmed outage still turns the run red and the alert text is logged, so nothing fails silently. The metrics counters above have no external threshold yet; they are watched in Grafana.
- Client IPs behind the Railway edge: Railway publishes no stable proxy CIDR, so the named-proxy list (`TRUSTED_PROXIES`) cannot name its edge. With `RAILWAY_REQUEST_IP=true` the service reads the edge-set `X-Real-IP` header instead (valid value only, peer fallback). The edge overwrites this header on edge traffic; requests on private networking inside the environment can forge it, so the flag stays off unless the deployment is edge-only.

## Layout

```text
services/observability/
  prometheus/     scrape configuration
  loki/           log storage configuration
  promtail/       log collection from container logs
  grafana/        provisioning and dashboards
```

## Where learning requests wait

Each process tracks `rugo_user_learning_in_flight` by operation and phase.
The `rugo_user_learning_phase_seconds` histogram also labels the outcome.
Compare `save`, `snapshot`, `profile`, `league_totals`, `league_page` and
`probe`. The `profile` series covers strong course-record reads, including
fallback from a failed follower timestamp.
Acquisition includes opening a connection when the pool is cold.
Hold time runs until release, including rollback or commit. A retry has
a separate lease. The hold outcome describes releasing the connection,
not whether the application returned a successful response. Check HTTP
statuses separately. Course material, imports and successful public profile
follower reads can also use this pool outside these six measurements.

For example, the following estimates the number of connections occupied
on average per operation over five minutes, summed across scraped replicas.

```promql
sum by (operation) (rate(rugo_user_learning_phase_seconds_sum{phase="hold"}[5m]))
```

League score pages also report an `admission` phase. Each process
allows at most `max(1, LEARNING_MAX_CONNS - 1)` simultaneous page leases
or acquisition attempts, with 16 waiting places per slot. The process
spends up to two seconds across admission and pool acquisition per checkout.
The query still uses its own deadline. The shared pool remains available
to saves, personal totals and probes, though they can still queue behind
other work. Personal totals bypass the page queue. Under contention,
one `league_totals` lease can cover up to 64 waiting readers on a single
UTC day. Compare leases to HTTP request counts to detect grouping. A shared
lookup that runs out of its three-second budget reports a canceled phase
and returns `league_busy` to remaining readers.
One-connection deployments have no spare slot.

Check for `full` or `timeout` in admission and `timeout` in acquisition.
These return HTTP 429 with `league_busy` and `Retry-After: 1`. Track them
separately from account or network limits. Only retry the standings read.
Once every caller leaves a shared read, the API cancels the batch.
