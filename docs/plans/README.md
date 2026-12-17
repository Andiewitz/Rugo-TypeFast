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
- [Ideal-state hardening](2026-12-13-ideal-state-hardening.md) - invariants I1–I12 and the stages that prove them
- [Courses and progress in CockroachDB](2026-12-15-cockroachdb-course-progress.md) - server as the truth for course and progress
- [Readiness remediation](2026-12-17-readiness-remediation.md) - close the gaps found in the 2026-12-17 readiness review

Start from [`_template.md`](_template.md). Update the plan as decisions change rather than creating parallel documents.
