# Optional Oracle deployment

- Owner — engineering
- Baseline — `af20308`
- Scope — deployable infrastructure and application roles, no cloud changes

## Decisions

One Go API remains the default on Railway and Compose. Start the same way
on Kubernetes. Scale copies of that process under CPU pressure. Optional
split mode gives public courses their own read-only credentials, route
set, readiness and replica budget. Keep sessions, progress writes, private
profiles, rank composition and background coordination together for now.

The [capacity trials](../tests-docs/scaling-throughput-results.md) found
contention on a shared host. Budget for peak pods and rollout overlap
before enabling autoscaling. Keep identity in PostgreSQL and learning in
CockroachDB. User IDs are time-ordered UUIDv7. Test native sharding on the
high-volume completion ledger before considering changes to other keys.

## Delivery and verification

1. Exercise default, core and course roles with shared middleware, cache
   and limits. Verify a course process boots without signing or mail keys.
2. Provision a private OKE control plane and worker pool in an existing
   network using Terraform. Validate with a mocked OCI provider.
3. Package Kubernetes workloads, independent autoscalers and NGINX TLS
   routing. Render both modes, check their schemas and test live routing.
4. Test an explicit CockroachDB sharding operation in a disposable database.
   Keep it outside migrations and pod startup.
5. Document sizing, prerequisites, rollout, rollback and staging tests.
   No automatic conversion between topologies, DNS changes or production DDL.
