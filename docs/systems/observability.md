# Observability

- Location: `services/observability`
- Runtime: Docker Compose, profile `observability`
- Stack: Prometheus 3.15, Alertmanager 0.28, Grafana 13, Loki 3.7, Promtail 3.6

## What it is for

Metrics, alerts, logs, and dashboards for the services. Users never see this stack; it is where you go when something looks wrong.

> Promtail reached end of life on March 2, 2026. This stack pins the last release, 3.6.11. When it needs replacing, move log collection to Grafana Alloy.

## Start it

```bash
docker compose --profile observability up -d
```

| Component | Endpoint |
| --- | --- |
| Grafana | http://localhost:3000 |
| Prometheus | http://localhost:9090 |
| Alertmanager | http://localhost:9093 |
| Loki | http://localhost:3100 |
| Dashboard folder | `Rugo` |
| Metrics | user service `http://localhost:9091/metrics` |

Every port binds to `127.0.0.1`, so none of this is reachable from another machine.

## How the pieces fit

1. The user service counts things and exposes them at `/metrics` on its own listener.
2. Prometheus scrapes that endpoint every 15 seconds, stores the series, and evaluates the rules in `prometheus/alerts.yml`.
3. Prometheus sends firing and resolved alerts to Alertmanager on `alertmanager:9093`.
4. Alertmanager groups alerts and posts them to a webhook. `alertmanager/entrypoint.sh` substitutes `ALERT_WEBHOOK_URL` into the mounted config template before startup; without the variable it uses `http://127.0.0.1:9099/alerts` and logs delivery failures while alerts stay visible in the Alertmanager UI.
5. Grafana reads Prometheus for graphs and alerts, and Loki for log lines.

## Alert rules

| Alert | Condition | Severity |
| --- | --- | --- |
| `RugoUserServiceDown` | `up{job="rugo-user"} == 0` for 2 minutes | critical |
| `RugoUserHighErrorRate` | 5xx share of requests above 5% for 2 minutes | critical |
| `RugoUserHighLatency` | p95 request latency above 1 second on a path for 5 minutes | warning |
| `RugoUserPanics` | any recovered panic in 5 minutes | critical |
| `RugoUserOutboxDead` | any dead outbox row in 10 minutes | warning |
| `RugoUserEmailDeliveryFailures` | more than 3 failed email sends in 10 minutes | warning |
| `RugoUserAuditWriteFailures` | any failed audit write in 10 minutes | warning |
| `RugoUserRevocationRefreshFailures` | any failed revocation snapshot refresh in 10 minutes | warning |
| `RugoUserRateLimitSpike` | more than 5 rate-limited requests per second for 5 minutes | warning |

The dashboard's request panels use the `path` label that the metric exposes
(`method`, `path`, `status`), and show request rate, unhealthy ratio, p95
latency, recovered panics, failure counters, rate limiting, firing alerts, and
error logs.

## Logs and errors

The service tells users little and tells operators everything.

- HTTP problem responses never include stack traces.
- Panics and unexpected failures are logged with a `stack_trace` field.
- Every log line carries `service` and `version`. Lines emitted while handling a request also carry that request's ID (`request_id`), including service-layer logs, so one failed request can be traced end to end. The running build is also exposed as `rugo_user_build_info{version}` on the metrics listener.
- Prometheus shows how often errors happen; Loki holds the detail.
- Failures that used to be log-only have counters, all present at zero after startup (Stage 5, I7 first half): `rugo_user_audit_write_failed_total` (a best-effort audit write failed; the request still succeeded), `rugo_user_outbox_dead_total` (a message was retired as dead), `rugo_user_email_delivery_failed_total` (a send failed and will be retried), `rugo_user_revocation_refresh_failed_total` (a snapshot reload failed; the previous snapshot is kept), and `rugo_user_retention_deleted_total{table}` (rows the sweeper removed; a failed table sweep adds nothing, because the counter counts deletions only). Prometheus alert rules watch these counters and the request/panic metrics; see the table above.
- The external checker (Stage 7) runs `.github/workflows/healthcheck.yml` on a five-minute cron from GitHub Actions. It probes `/healthz` and `/readyz`; one failure is logged, a second failure about a minute later posts an alert and turns the run red. The alert kind tells the two outage shapes apart: `process down` (both probes fail) versus `database unavailable` (`/readyz` fails while `/healthz` still answers). The destination is the generic `ALERT_WEBHOOK_URL` repository secret, which accepts a JSON POST. Until the owner sets it, a confirmed outage still turns the run red and the alert text is logged, so nothing fails silently.
- Client IPs behind the Railway edge: Railway publishes no stable proxy CIDR, so the named-proxy list (`TRUSTED_PROXIES`) cannot name its edge. With `RAILWAY_REQUEST_IP=true` the service reads the edge-set `X-Real-IP` header instead (valid value only, peer fallback). The edge overwrites this header on edge traffic; requests on private networking inside the environment can forge it, so the flag stays off unless the deployment is edge-only.

## Layout

```text
services/observability/
  prometheus/     scrape configuration and alert rules
  alertmanager/   alert routing template and entrypoint
  loki/           log storage configuration
  promtail/       log collection from container logs
  grafana/        provisioning and dashboards
```
