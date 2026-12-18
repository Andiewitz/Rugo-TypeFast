# Observability tests

Grafana, Prometheus, Alertmanager, Loki, and Promtail are best exercised
through the Compose profile because they depend on live infrastructure.

## Quick checks

```bash
docker compose --profile observability config
docker compose --profile observability up -d
curl -sf http://localhost:9091/metrics | rg '^# HELP'
curl -sf http://localhost:9090/-/ready
curl -sf http://localhost:9090/api/v1/rules
curl -sf http://localhost:9093/-/ready
curl -sf http://localhost:3100/ready
```

The API port deliberately answers `404` for `/metrics`; if the scrape fails,
check `METRICS_ADDR` rather than the API routes.

Grafana can be inspected at http://localhost:3000. The dashboard is under the
`Rugo` folder. Alert rules are in
`services/observability/prometheus/alerts.yml`; Alertmanager is at
http://localhost:9093.

## Config checks

`tests/observability-config.test.mjs` runs in `npm run test:lesson` and checks
that Prometheus loads the rule file and targets Alertmanager, the expected
alert rules exist, the Alertmanager webhook template and entrypoint are wired,
Compose mounts them, and the Grafana dashboard uses the metric's real `path`
label and health panels.

To validate the Prometheus config with the same image version:

```bash
docker run --rm -v "$PWD/services/observability/prometheus:/etc/prometheus:ro" \
  --entrypoint /bin/promtool prom/prometheus:v3.15.1 \
  check rules /etc/prometheus/alerts.yml
```

## Alert webhook

Set `ALERT_WEBHOOK_URL` before starting Compose to receive JSON POSTs. Without
it, Alertmanager still starts, firing alerts show at http://localhost:9093, and
webhook delivery errors appear in the Alertmanager container logs.

## Safety

Detailed traceback/stack information is never returned to HTTP callers. It is
deliberately kept in structured logs that the observability stack ingests.
