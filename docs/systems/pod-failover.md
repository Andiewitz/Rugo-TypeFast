# Surviving a pod failure

Use the [high availability profile](../../deploy/rugo/high-availability.yaml)
when keeping traffic flowing during a restart matters. The default chart
can drop to one pod. At that floor, losing the pod leaves a gap until
a healthy replacement starts. CPU scaling cannot close this gap.

## Before taking traffic

1. Provide at least two eligible worker nodes with spare CPU, memory and
   pod IPs for a surge. The Terraform default is one node. Increase
   `workers.count` in the [OKE configuration](oci-deployment.md) for this
   deployment. Distribute workers across failure domains where available.
   Check that one surviving replica can serve peak traffic during recovery.
2. Verify SQL headroom after reserving administration and migration
   connections. At three replicas, the chart budgets seven processes per
   Go role including rollout overlap. Both bundled topologies need at least
   14 usable connections per database. The profile never raises these
   budgets on its own.
3. Use the image, origin, proxy subnet and Secrets from the [OKE
   runbook](oci-deployment.md). Add the following flags to a new install.
   Use `-f deploy/rugo/split.yaml` before the profile for split mode.
   Set the two variables from measured database allowances.

```bash
helm upgrade --install rugo deploy/rugo "${options[@]}" \
  -f deploy/rugo/high-availability.yaml \
  --set "budgets.postgres=${PG_USABLE:?},budgets.learning=${CR_USABLE:?}" \
  --wait --timeout 8m
kubectl -n rugo get pods -o wide
kubectl -n rugo get hpa,pdb
kubectl -n rugo get endpointslices
```

Wait for **two ready endpoints per active role on different nodes** before
cutover. The HPA can take time to set the initial floor. Check placement
again after scaling down, rescheduling or changing worker pools. The
scheduler considers each rollout separately and requires two hostname
domains for a multi-pod floor. A second pod can stay Pending if the
cluster has only one eligible node. Restore worker capacity before a drain.

For a fixed pair on the default SQL budgets, set
`api.minReplicas=2,edge.minReplicas=2` on the base chart. Include
`courses.minReplicas=2` when using the split overlay. Matching the default
ceiling of two removes the HPA for that deployment.

## Recovery responsibilities

- The kubelet probes readiness every three seconds. Two consecutive
  failures mark the pod unready. A failed readiness check removes a
  backend from ready endpoints while a liveness failure can restart it.
  A Deployment replaces a lost pod even if CPU demand is low.
- A disruption budget permits one unavailable pod per protected workload
  during voluntary evictions. Kubernetes can still evict an unhealthy pod.
  Crashes and forced deletions bypass that budget. Deployment rollouts
  use their own zero-unavailable, one-surge strategy.
- For a planned shutdown, the API waits 12 seconds before SIGTERM and
  has a 75-second total termination grace period. NGINX waits 10 seconds
  and has 60 seconds total. Sudden process loss skips this drain.
- If NGINX itself dies, the Service routes new connections to ready
  gateways after endpoint updates. With an Oracle network load balancer
  and local external traffic policy, a node without a ready local gateway
  must also leave the healthy backend set. Confirm the real health-check
  timing in staging. Established TCP connections cannot move between pods.
- All replicas depend on shared stores. Database outages can make every
  API unready. Check PostgreSQL and CockroachDB health before scaling out
  further. Redis fallback and its tradeoffs are [documented separately](horizontal-scaling.md).

## What a learner sees

When a pod stops, the EndpointSlice controller updates the ready backend
list. NGINX re-resolves headless Service names every two seconds. DNS
caches and failure detection can delay removal. A failed upstream attempt
can take a peer out of rotation for five seconds while another peer exists.
A healthy replacement joins automatically after readiness and discovery.

| Request at the instant of failure | Gateway behavior |
| --- | --- |
| GET, HEAD or OPTIONS | At most two upstream attempts in total on connection errors, timeouts, malformed headers or HTTP 502/503/504. A retry needs another peer and must happen before response data reaches the client. |
| HTTP 429 or validation failure | Return the original response. Preserve the rate limiter's cooldown. |
| POST, PATCH, PUT or DELETE | Send once. A lost response can mean the write already committed. The client keeps unresolved lesson saves and retries the original completion ID. Other actions need their own recovery semantics. |
| Response already streaming | An interrupted connection can fail. A new request can reach a healthy replica. |

For backends with a floor of two or more, NGINX uses a 250 ms connection
timeout within the cluster. It waits up to 800 ms between course response
reads and four seconds for other reads. The retry windows are 1.1 and
4.5 seconds respectively. These settings leave room for another attempt
within the client's typical 2.4 and 10 second deadlines. They cannot
guarantee total latency. Tune against actual network and database timing.
One-pod floors retain the original connect and read timeouts.

Inspect edge access logs for `upstream=503, 200` to identify a successful
retry. Check the failed backend, pool saturation and endpoint membership
if retries persist. Another pod cannot repair an unavailable shared store.

## Failure rehearsal

The [deployment workflow](../../.github/workflows/deployment-checks.yml)
runs two independent exercises on disposable runners. Run them separately
on a host with Docker, kind, kubectl, Helm, Go and Python installed.

- `tests/deploy/kind.sh scaling` verifies a single course pod scales to two
  under load and returns to one after the test cooldown.
- `tests/deploy/kind.sh failover` starts two worker nodes with the
  availability profile. An in-cluster client opens fresh TLS connections
  through the gateway Service. A port-forward would stay pinned to one
  gateway.

Both runs create their own cluster and disposable databases. They share
the same loopback ports, so run them in sequence on a single host.
Failures report the stage, ready counts and endpoint state in CI
annotations. Check those before investigating the affected pod logs.

The drill forces the removal of a serving core, course and gateway pod,
one at a time. It checks the authenticated progress endpoint returns 401
to an anonymous client and validates the public course shape. The job
requires access-log evidence of traffic to the original and surviving
pods. It verifies the old UID leaves the ready endpoints, the survivor
remains, and the replacement restores a pair on separate workers.

The CI job summary reports misses for each group of 40 requests. The
first and last 12 must all succeed. At most three transport or gateway
failures are allowed in between. This is a regression check under light
load. Repeat under expected peak load with the real Oracle load balancer
before setting an availability objective. Test a worker outage separately.
