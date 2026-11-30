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
- [Leaderboards, profiles, and progress sync](2026-11-30-leaderboards-and-progress.md) - hourly boards on server-owned progress, with profiles and account isolation

Start from [`_template.md`](_template.md). Update the plan as decisions change rather than creating parallel documents.
