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

## Logs and errors

The service tells users little and tells operators everything.

- HTTP problem responses never include stack traces.
- Panics and unexpected failures are logged with a `stack_trace` field.
- Every log line carries `service` and `version`. Lines emitted while handling a request also carry that request's ID (`request_id`), including service-layer logs, so one failed request can be traced end to end. The running build is also exposed as `rugo_user_build_info{version}` on the metrics listener.
- Prometheus shows how often errors happen; Loki holds the detail.
- Failures that used to be log-only have counters, all present at zero after startup (Stage 5, I7 first half): `rugo_user_audit_write_failed_total` (a best-effort audit write failed; the request still succeeded), `rugo_user_outbox_dead_total` (a message was retired as dead), `rugo_user_email_delivery_failed_total` (a send failed and will be retried), `rugo_user_revocation_refresh_failed_total` (a snapshot reload failed; the previous snapshot is kept), and `rugo_user_retention_deleted_total{table}` (rows the sweeper removed; a failed table sweep adds nothing, because the counter counts deletions only). Alert thresholds for these belong to Stage 7's external checker.

## Layout

```text
services/observability/
  prometheus/     scrape configuration
  loki/           log storage configuration
  promtail/       log collection from container logs
  grafana/        provisioning and dashboards
```
