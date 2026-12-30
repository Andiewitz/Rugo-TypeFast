# 4 · What happens when a serving pod disappears?

[PR #66](https://github.com/Andiewitz/Rugo-TypeFast/pull/66) · 30 December 2026 · [Deployment plan](../plans/2026-12-30-oci-deployment.md)

The throughput tests left a good reason to run two copies even when one
could serve more traffic on a fixed host. If the only API disappears,
a learner has to wait for its replacement. A second healthy API can
handle new requests while Kubernetes restores the pair.

**Deployment status at the merge.** The [Railway workflow](https://github.com/Andiewitz/Rugo-TypeFast/actions/runs/52665659349)
verified the API revision, frontend assets and live browser smoke tests.
The Oracle path was implemented and exercised on disposable infrastructure.
The merge provisioned no Oracle resources, changed no production replica
counts and ran no production sharding operation.

## One binary, two deployment choices

The default Go process handles every route. An operator can also deploy
the same image as `core` and `courses`. Only public course delivery moves.
The core still owns the transaction that validates a level and saves it.
It can finish a lesson without a network call to the reader.

```mermaid
flowchart TD
    Browser --> NLB["Optional Oracle network load balancer"]
    NLB --> Edge["NGINX gateways · TLS"]
    Edge -->|"All routes by default"| API["Go monolith or core replicas"]
    Edge -.->|"Only /v1/courses/ in split mode"| Reader["Read-only course replicas"]
    API --> PG[("PostgreSQL · identity and profiles")]
    API --> CR[("CockroachDB · learning")]
    API --> R[("Redis · limits and revocations")]
    Reader --> CR
    Reader --> R
```

The reader gets SELECT access to the four course tables, a separate secret
and no identity database, signing keys or SMTP credentials. NGINX strips
cookies and authorization on course traffic. Both roles use the same
learning cluster. A separate course database would need its own publishing
and consistency protocol.

The autoscaler changes the number of copies of an existing role. Changing
roles is an explicit release decision. The [cutover procedure](../systems/oci-deployment.md)
stages a second release so old and new gateways cannot disagree about which
API serves a route. Both releases must fit during the overlap. Keeping
the old one available makes it possible to move traffic back.

## Capacity has three different limits

**Machines.** [Terraform](../../infra/oci/main.tf) defines a private Oracle
Kubernetes Engine cluster on a supplied network. Its managed worker pool
defaults to one AMD64 E4 Flex worker, two OCPUs and 16 GiB, with a maximum
of 31 pods per node before allowing for system pods. Node count is fixed.
The operator supplies networking, private data services, DNS, certificates,
metrics collection and enforcement of network policies. Terraform validation
and six mocked provider tests checked configuration without purchasing capacity.

**Processes.** The [Helm chart](../../deploy/rugo/templates/_helpers.tpl)
creates a Horizontal Pod Autoscaler for each active role whose floor and
ceiling differ. The target is 65% of requested CPU. For a 250 millicore API
request that is 162.5 millicores per pod. Scale-up adds at
most one pod per 30 seconds. Scale-down considers five minutes of recommendations
and removes at most one per 90 seconds. Waiting on SQL can keep CPU low.

**Connections.** The chart reserves for a draining generation and one surge
pod. For a Go deployment capped at three, `2 × 3 + 1 = 7` process slots
must fit. Multiply by the pool size and sum separately for each database.
Administration, migrations and unrelated clients need their own allowance.

| Deployment | API replicas | Learning connections available to core at floor | PostgreSQL budget | CockroachDB budget |
| --- | --- | ---: | ---: | ---: |
| Default monolith | 1–2 | 2 | 10 | 10 |
| Fixed pair | 2 | 4 | 10 | 10 |
| High availability, monolith | 2–3 | 4 | 14 | 14 |
| High availability, split | 2–3 per role | 2 | 14 | 14 |
| Monolith with six per store per API | 2–3 | 12 | 42 | 42 |

These are minimum usable **budgets** under the chart policy. Actual steady
usage can be much lower. The default allowance is 12 per database. The
[availability overlay](../../deploy/rugo/high-availability.yaml) requires
an explicit increase for the three-pod ceiling. It never increases the
database’s real capacity. The [eight rendering checks](evidence/helm-budgets.csv)
each passed at the calculated budget and rejected one fewer learning connection.

The [split overlay](../../deploy/rugo/split.yaml) gives a learning connection
to each core and each reader. That cuts the connections available to saves
in half at the two-pod floor. The reader cannot lend its idle slot to core.

## Sudden failure and planned maintenance

The availability profile requires two eligible worker hostnames. Kubernetes
spreads replicas across hosts. A lone worker may leave the second copy
pending. If one of two workers disappears, the remaining worker can keep
serving, but restoring the pair requires another eligible host. Placement
across independent failure domains still needs an operator to provide them.

- **Crash.** Readiness probes run every three seconds. Two consecutive
  failures mark a pod unready. Kubernetes updates ready endpoints and the
  Deployment replaces lost pods without waiting for CPU pressure. Liveness
  is a separate process check.
- **Planned change.** Rolling updates allow one surge pod and zero
  unavailable replicas. A disruption budget allows one unavailable pod
  during voluntary eviction. A crash bypasses that budget. API and gateway
  shutdown include 12 and 10 seconds of drain time respectively within
  total grace periods of 75 and 60 seconds.
- **Backend routing.** [NGINX](../../deploy/rugo/templates/_nginx.tpl)
  chooses the peer with the fewest active connections. It refreshes DNS
  for headless Services every two seconds. One failed upstream attempt can
  exclude a peer for five seconds when an alternative exists. Detection
  and discovery take time, so a request can still hit a failing peer.
- **Gateway loss.** The Kubernetes Service routes new connections to
  ready gateways. Existing TCP connections cannot migrate. With the
  optional Oracle load balancer and local external traffic policy, the
  node also has to leave load-balancer rotation when its local gateway dies.

| Request at failure | Gateway action |
| --- | --- |
| GET, HEAD or OPTIONS | One alternate peer at most on a connection error, timeout, invalid header or 502–504, before response bytes reach the caller |
| 429 or a validation error | Return the original response, preserving any cooldown |
| POST, PUT, PATCH or DELETE | One upstream attempt. Only the caller knows whether it can safely resubmit. |
| Interrupted lesson save | The client can retry its persisted completion ID. The database resolves whether it already committed. |

At a two-pod floor the gateway gives a read 250 ms to connect. Read
timeouts are 800 ms for courses and four seconds for other reads. Retry
windows are 1.1 and 4.5 seconds respectively. Total latency can exceed
these windows because the second attempt can start near the deadline.

## What the drills proved

The first combined Kubernetes job failed. We separated the scaling and
failure exercises into independent clusters and added stage diagnostics.
The [final run](https://github.com/Andiewitz/Rugo-TypeFast/actions/runs/52653849817)
passed both. The initial failure alone did not identify a specific cause.

The scaling test moved from one ready course pod to two, then back to one.
It used a 25 millicore request and a 45-second stabilization window to
exercise the controller quickly. The shipped reader requests 150 millicores
and the chart uses a five-minute window.

The [failure drill](../../tests/deploy/pod_failover.py) opened fresh HTTPS
connections through the in-cluster Service, avoiding a port-forward pinned
to a particular gateway. It forcibly deleted a pod that had served traffic.
Access logs proved the survivor served requests. EndpointSlices confirmed
the old identity disappeared and a new ready pair spanned two workers.

| Pod removed | Expected response | Observed | Pair restored |
| --- | --- | ---: | --- |
| Core | 401 for anonymous progress | 40/40 | Yes |
| Course reader | 200 and 13 chapters | 39/40 | Yes |
| Gateway | 200 and 13 chapters | 40/40 | Yes |

The first and last 12 samples had to pass. The middle permitted up to
three transport or gateway failures per drill. One course request missed.
The 119 expected responses demonstrate recovery under light traffic.
They cannot establish availability for authenticated saves or a full
worker outage. Separate [gateway tests](../../tests/deploy/test_edge.py)
verified read retry and single-attempt writes. The [runbook](../systems/pod-failover.md)
covers operator checks before cutover.

## What sharding changed

The optional [index rewrite](../../infra/cockroach/shard-attempts.sql)
hashes both identifiers of an attempt into eight buckets. A deduplication
lookup knows both keys. A history scan by account alone could visit every
bucket. The daily score index stays ordered for the leaderboard.

A disposable 1,024-row rehearsal checked replay and the reverse operation.
In a second rehearsal, three local CockroachDB containers held 8,192
attempts with closely spaced account IDs. The eight buckets held 948–1,080
rows each, with three voting replicas per range. The nodes held 4, 4 and 0
range leases across ten observations. No replay inserted a duplicate.
Exact comparisons passed before and after reversing the change.

Even row counts did not deliver even lease ownership. All containers shared
a host. The [operator procedure](../tests-docs/cockroach-sharding.md) therefore
keeps both directions outside startup and migrations. We still need evidence
of a hot range, cross-host behavior and a benefit that justifies a rewrite.

---

[Scaling Rugo](README.md) · [← Throughput](03-throughput.md) · [Where it breaks →](05-where-it-breaks.md)
