# Plan: observability alerts and support tickets

- Status: done
- Owner: engineering
- Created: 2026-12-17
- Target: make the local observability stack actionable with alert rules and an Alertmanager path, and add a Support page that exports agent-ready ticket JSON by category

## Problem

The local stack already collects user-service metrics and logs in Prometheus,
Grafana, Loki, and Promtail. It has no alert rules, no Alertmanager, and the
existing dashboard queries use a `route` label while the metric exposes `path`,
so the main request panels show no useful data.

Learners also have no place to report a bug, request a feature, or describe an
account issue. When they do report one, a human must turn it into useful context
before an agent can work on it.

## Goals

- Add Prometheus alert rules for availability, error rate, latency, panics, and
  the existing failure counters.
- Add Alertmanager with a webhook receiver whose URL can come from
  `ALERT_WEBHOOK_URL`, and wire Prometheus to it.
- Fix the existing Grafana dashboard label mismatch and add panels for latency,
  failure counters, rate limiting, and firing alerts.
- Add a Support page with Bug, Feature, and Account issue categories.
- Generate a downloadable JSON ticket immediately on submit. The ticket carries
  safe diagnostics and agent instructions, never the learner's email, password,
  or access token.
- Email a copy of each submitted ticket to the support inbox
  (`SUPPORT_EMAIL`, default `galletoandre94@gmail.com`) through the existing
  outbox mailer, with the downloaded JSON as the fallback when email fails.
- Keep a local ticket history in `rugo-support-tickets-v1` with category
  filters, re-download, copy, and remove actions.
- Keep the design system: purple structure, orange primary action, green
  success, amber attention, red errors, Fredoka headings, Nunito body, motion
  tokens, reduced-motion support.

## Non-goals

- Creating a backend ticket table or an admin ticket queue. The server only
  queues the support email in `outbox_events` for delivery retry.
- Paging a real on-call service by default. The webhook URL is deployment
  configuration.
- Replacing the external healthcheck workflow or adding a new monitoring
  vendor.
- Collecting client analytics or error telemetry.

## Requirements (locked)

| Id | Given | When | Then |
| --- | --- | --- | --- |
| R1 | The observability profile is running | Prometheus evaluates the stack | Alert rules cover service down, high error ratio, high p95 latency, panics, dead outbox rows, email delivery failures, audit write failures, revocation refresh failures, and rate-limit spikes, and Prometheus sends firing alerts to Alertmanager |
| R2 | Alertmanager starts with or without `ALERT_WEBHOOK_URL` | Alerts fire or resolve | Alertmanager routes them to a webhook receiver using the configured URL, or the documented local placeholder when the variable is unset |
| R3 | A learner opens the Support page | They choose a category and submit a valid ticket | A JSON file downloads immediately, the ticket is saved to local history, and the page shows a success notice |
| R4 | A learner submits invalid ticket text | They submit the form | No file downloads and the page shows clear field errors for title, description, steps, expected behavior, or priority |
| R5 | A learner has tickets in local history | They filter by Bug, Feature, or Account issue | The list shows only tickets in that category, and counts match the stored tickets |
| R6 | A learner downloads or copies a ticket | They inspect the JSON | It contains schema version 1, id, category, normalized fields, safe diagnostics, and agent instructions; it contains no email, password, access token, or authorization header |
| R7 | Browser storage is blocked or corrupt | The learner opens Support | The page still works, shows an empty history or a storage warning, and downloads still work |
| R8 | A Grafana user opens the Rugo dashboard | The user views request panels | Queries use the metric's real `path` label and show request rate, unhealthy ratio, p95 latency, recovered panics, failure counters, rate limiting, and firing alerts |
| R9 | A learner submits a valid ticket | The browser posts it to the API | The JSON still downloads immediately, the API validates it and queues an email to `SUPPORT_EMAIL`, and the page reports whether delivery was accepted or unavailable |
| R10 | A learner submits bad ticket data to the API | The request reaches `POST /v1/support/tickets` | The API rejects it with a validation error and queues no email; the endpoint is rate limited and checks the origin |

## Decisions

| Decision | Chosen approach | Cost / rejected alternatives |
| --- | --- | --- |
| Ticket delivery | Client-side JSON download plus local history, plus `POST /v1/support/tickets` queues an email to `SUPPORT_EMAIL` through the outbox | No server search or ticket table. Rejected: storing tickets in a new database table because the request asks for an immediate downloadable file and an email is enough; rejected: SSH tunnel or local-only relay because the deployed API must send directly |
| Ticket safety | Whitelist diagnostics fields in `support.ts`; never send auth data | Tickets are less detailed for debugging auth failures. Rejected: dumping `localStorage` or request headers because that leaks tokens |
| Ticket categories | One `category` enum (`bug`, `feature`, `account`) used by form, filter, tags, id prefix, and agent checks | Three forms would duplicate validation. Rejected: free-form labels that cannot be filtered reliably |
| Alert delivery | Prometheus rules -> Alertmanager -> webhook; URL substituted at container start from `ALERT_WEBHOOK_URL` | Adds one container. Rejected: Grafana-only alerting because Prometheus rules stay usable without Grafana; rejected: hard-coded webhook URL because it would be wrong for every deployment |
| Alert scope | Alert on existing metrics only | Some failure modes still rely on logs/external healthcheck. Rejected: adding new endpoint probes or a blackbox exporter in this pass |
| Dashboard | Fix the existing `Rugo` dashboard instead of replacing it | One dashboard is easier to keep current. Rejected: a second overlapping dashboard |

## Architecture map

- `services/observability/prometheus/prometheus.yml`: scrape config, rule file,
  Alertmanager target.
- `services/observability/prometheus/alerts.yml`: alert rules and severities.
- `services/observability/alertmanager/alertmanager.yml`: route and webhook
  receiver template.
- `services/observability/alertmanager/entrypoint.sh`: substitutes
  `__ALERT_WEBHOOK_URL__` safely and starts Alertmanager.
- `services/observability/grafana/dashboards/user-service/overview.json`:
  corrected label queries and new health panels.
- `services/user/internal/support/service.go`: ticket validation and support
  email formatting/queueing.
- `services/user/internal/httpapi/support.go`: `POST /v1/support/tickets`
  handler and route.
- `client/app/src/support.ts`: pure validation, ticket builder, JSON serializer,
  API request body, filename, download helper, local history, filters, counts.
- `client/app/src/supportApi.ts`: posts a ticket to the API.
- `client/app/src/pages/SupportPage.tsx` + `.css`: Support form, category
  filters, ticket history, download/copy/remove actions, delivery notices.
- `client/app/src/pages/LearnPage.tsx`, `progress.ts`, `components/Sidebar.tsx`,
  `components/Icon.tsx`: page slot, navigation item, and icons.
- `tests/support.test.mjs`, `tests/observability-config.test.mjs`,
  `services/user/internal/support/service_test.go`: intent tests.

## Failure modes

- **No webhook URL set.** Alertmanager still starts and shows alerts in its UI;
  the webhook delivery error is logged. Operators can set `ALERT_WEBHOOK_URL`
  and restart Alertmanager.
- **Alertmanager unavailable.** Prometheus keeps evaluating rules and shows
  alerts as firing in its own UI; delivery resumes when Alertmanager returns.
- **Blocked browser storage.** Ticket creation and download continue; the page
  keeps the just-created ticket in memory and reports that history could not be
  saved.
- **Invalid ticket content.** Validation stops the download and shows inline
  errors. No partial ticket is stored.
- **Download blocked by browser.** The ticket is still stored locally and can
  be downloaded again from the history card.

## Tasks

1. Add Prometheus alert rules and Alertmanager service/config with environment
   wiring in Compose. ✅
2. Fix dashboard labels and add latency, failure, rate-limit, and alert panels. ✅
3. Add pure support-ticket validation, builder, JSON export, history, and
   download helpers with node tests. ✅
4. Add the Support page with category form, filters, history actions, and
   navigation wiring. ✅
5. Compact the desktop sidebar at short heights so all eight navigation items
   clear Rugo. ✅
6. Update observability, client-app, privacy, test docs, and plan status. ✅
7. Add support ticket email delivery to `SUPPORT_EMAIL` through the outbox with
   validation, rate limiting, client delivery notice, tests, and docs. ✅

All tasks are complete on `dev/observability-support`.

## Support email follow-up

PR #52 was checked after the first push: it is mergeable and all CI checks
passed. The support inbox is `galletoandre94@gmail.com` (`SUPPORT_EMAIL`
default). Gmail rejected the supplied password for SMTP (535 5.7.8 Bad
Credentials), so no secret is stored in the repository; put a Google App
Password in the `app_secrets` table on the deployment before email delivery
can work (see "SMTP password from the database" below).
`.freebuff/` is already in `.gitignore` and was added to `.dockerignore` too.

### SMTP password from the database

`SMTP_PASSWORD` is not set on the deployment as an environment variable. The
API reads it once at startup from the `app_secrets` table in PostgreSQL, and
configures the mailer from that value. Set or read it with the admin CLI:

```bash
/admin set-secret SMTP_PASSWORD '<16-character Google App Password, no spaces>'
/admin get-secret SMTP_PASSWORD
```

The migration `0009_app_secrets.sql` creates the table. If production starts
with `MAILER=smtp`, a `SMTP_USERNAME`, and no row, startup stops with a message
that names `admin set-secret`. Environment variables win when both exist, so a
local override keeps working.

The default `MAILER=log` in local development logs ticket metadata but does
not deliver mail; use Mailpit locally or set real SMTP variables in production.

## Validation

- `npm run test:lesson`: passed   (137 tests, including 11 support ticket tests
  and 5 observability config tests).
- `npm run typecheck`: passed (app, site, Go vet).
- `npm run build`: passed (Vite chunk-size warning only).
- `npm run lint`: 0 errors, 7 pre-existing warnings.
- `docker compose --profile observability config`: passed.
- `promtool check rules`: passed (9 rules found).
- `promtool check config`: passed (Prometheus config and alert rule file valid).
- Alertmanager `v0.28.1` container with a webhook URL containing `&`:
  started, rendered `/tmp/alertmanager.yml`, loaded the configuration, and
  listened on port 9093; `sh -n` passed for the entrypoint.
- Browser check at 1280×720 and 390×844: Support form validation, category
  switching (Bug, Feature request, Account issue field labels), JSON download
  filename/content, local history save, category filter counts, copy JSON,
  download again, remove, and phone layout with no horizontal overflow; sidebar
  compacted so `Settings` is clear of Rugo.
- Not checked: a full live Prometheus scrape with a firing alert webhook
  delivery, because the observability profile containers were not started as a
  stack; rules and routing were validated with `promtool` and Alertmanager.
