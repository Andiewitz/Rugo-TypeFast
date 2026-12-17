# Plans

Use this directory for design and implementation plans before significant work begins. A plan should be specific enough to review and small enough to finish.

## Naming

`YYYY-MM-DD-short-slug.md`

## Status values

- draft
- approved
- in progress
- done
- abandoned

## Current plans

- [User service](2026-10-27-user-service.md) - registration, login, accounts, authorization
- [Share the ban list across servers](2026-11-16-revocation-fanout.md) - Redis as a messenger, PostgreSQL as the truth
- [Daily leagues and quests](2026-12-17-daily-leagues-quests.md) - UTC-midnight leaderboard, daily quests, and daily-loop UX
- [Product and UX follow-ups](2026-12-17-product-ux-followups.md) - onboarding, result loop, streak clarity, sprint, sharing, achievements, friends, and practice tools
- [Observability alerts and support tickets](2026-12-17-observability-support.md) - Prometheus alert rules, Alertmanager webhook delivery, Grafana health panels, agent-ready JSON support tickets, and support ticket email delivery

Start from [`_template.md`](_template.md). Update the plan as decisions change rather than creating parallel documents.
