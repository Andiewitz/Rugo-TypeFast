import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = path => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

test('Prometheus loads alert rules and sends alerts to Alertmanager', () => {
  const config = read('services/observability/prometheus/prometheus.yml')
  assert.match(config, /rule_files:/)
  assert.match(config, /\/etc\/prometheus\/alerts\.yml/)
  assert.match(config, /alertmanagers:/)
  assert.match(config, /alertmanager:9093/)
})

test('alert rules cover availability, errors, latency, and failure counters', () => {
  const rules = read('services/observability/prometheus/alerts.yml')
  const alerts = [
    'RugoUserServiceDown',
    'RugoUserHighErrorRate',
    'RugoUserHighLatency',
    'RugoUserPanics',
    'RugoUserOutboxDead',
    'RugoUserEmailDeliveryFailures',
    'RugoUserAuditWriteFailures',
    'RugoUserRevocationRefreshFailures',
    'RugoUserRateLimitSpike',
  ]
  for (const alert of alerts) {
    assert.match(rules, new RegExp(`alert: ${alert}`), `missing ${alert}`)
  }
  assert.match(rules, /up\{job="rugo-user"\} == 0/)
  assert.match(rules, /rugo_user_http_requests_total\{status=~"5\.\."\}/)
  assert.match(rules, /histogram_quantile\(0\.95/)
  assert.match(rules, /rugo_user_panics_total/)
  assert.match(rules, /rugo_user_outbox_dead_total/)
  assert.match(rules, /rugo_user_email_delivery_failed_total/)
  assert.match(rules, /rugo_user_audit_write_failed_total/)
  assert.match(rules, /rugo_user_revocation_refresh_failed_total/)
  assert.match(rules, /status="429"/)
  assert.match(rules, /severity: (critical|warning)/)
  assert.match(rules, /for: /)
})

test('Alertmanager routes through a configurable webhook receiver', () => {
  const config = read('services/observability/alertmanager/alertmanager.yml')
  assert.match(config, /receiver: rugo-webhook/)
  assert.match(config, /webhook_configs:/)
  assert.match(config, /url: '__ALERT_WEBHOOK_URL__'/)
  assert.match(config, /send_resolved: true/)
  const entrypoint = read('services/observability/alertmanager/entrypoint.sh')
  assert.match(entrypoint, /ALERT_WEBHOOK_URL/)
  assert.match(entrypoint, /__ALERT_WEBHOOK_URL__/)
  assert.match(entrypoint, /exec \/bin\/alertmanager/)
})

test('compose starts Alertmanager and mounts alert config', () => {
  const compose = read('compose.yaml')
  assert.match(compose, /alertmanager:/)
  assert.match(compose, /prom\/alertmanager:/)
  assert.match(compose, /services\/observability\/prometheus\/alerts\.yml:\/etc\/prometheus\/alerts\.yml:ro/)
  assert.match(compose, /services\/observability\/alertmanager\/alertmanager\.yml:\/etc\/alertmanager\/alertmanager\.yml\.tpl:ro/)
  assert.match(compose, /services\/observability\/alertmanager\/entrypoint\.sh:\/usr\/local\/bin\/alertmanager-entrypoint\.sh:ro/)
  assert.match(compose, /127\.0\.0\.1:9093:9093/)
  assert.match(compose, /ALERT_WEBHOOK_URL:/)
})

test('Grafana dashboard uses real metric labels and covers health panels', () => {
  const dashboard = JSON.parse(read('services/observability/grafana/dashboards/user-service/overview.json'))
  const expressions = dashboard.panels.flatMap(panel => (panel.targets ?? []).map(target => target.expr ?? ''))
  const all = expressions.join('\n')
  assert.doesNotMatch(all, /by \(route/)
  assert.doesNotMatch(all, /\{route=/)
  assert.match(all, /by \(path, status\)/)
  assert.match(all, /histogram_quantile\(0\.95/)
  assert.match(all, /rugo_user_outbox_dead_total/)
  assert.match(all, /rugo_user_email_delivery_failed_total/)
  assert.match(all, /rugo_user_audit_write_failed_total/)
  assert.match(all, /rugo_user_revocation_refresh_failed_total/)
  assert.match(all, /status="429"/)
  assert.match(all, /ALERTS/)
})
