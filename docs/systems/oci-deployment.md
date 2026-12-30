# Deploying Rugo on Oracle Kubernetes Engine

Keep the existing Railway or Compose deployment for a single Go process.
The [Helm chart](../../deploy/rugo/values.yaml) adds an optional path for
the HTTP API. Serve the browser build separately as today. Set
`VITE_API_URL` to the HTTPS API origin when building that client.

| Deployment | Starting processes | What scales under load |
| --- | --- | --- |
| Existing single host | One API with all routes, local limits by default | Fixed |
| Kubernetes monolith | One NGINX and one API with all routes | NGINX and API independently |
| Kubernetes split | One NGINX, one core API and one public course reader | Each deployment independently |

```mermaid
flowchart TB
    Browser -->|HTTPS| Entry["Optional Oracle network load balancer"]
    Entry -->|TCP 443, client IP preserved| Edge["NGINX · TLS and ready-pod DNS"]
    Edge -->|All API paths in monolith mode| Main["Go API · monolith or core"]
    Edge -->|Split mode · /v1/courses/ only| Course["Public courses · read only"]
    Main --> PG[("PostgreSQL · identity, sessions, profiles and mail")]
    Main --> CR[("CockroachDB · progress, rank and course data")]
    Course -->|SELECT on four tables| CR
    Main --> Redis[("Redis · rate limits and revocation events")]
    Course -->|Rate limits| Redis
    HPA["One CPU autoscaler per deployment"] -.-> Edge
    HPA -.-> Main
    HPA -.-> Course
```

In split mode the core API serves the remaining public routes. Login,
profile privacy, score composition, session revocation and transaction
ownership stay together. No network call to the public reader is needed
to save a lesson. The reader uses a different SQL role on the same
learning cluster. Publishing course data to a separately managed cluster
would also require a versioned publication and consistency procedure.

## Scaling policy

By default each HPA starts at one, targets **65% of the CPU request**, can add one
pod per 30 seconds, and considers five minutes of recommendations before
removing at most one per 90 seconds. With a 250m request the API target
is about 163 millicores per pod. Kubernetes samples metrics periodically,
so a traffic burst can arrive before capacity. Equal `minReplicas` and
`maxReplicas` set a fixed count without an HPA. Each default cap is two.

For continuity through a single pod failure, see the [two-worker
deployment and failover checks](pod-failover.md). The optional profile
keeps at least two pods of each active role and can scale to three.

Helm reserves a conservative peak of `2 × maxReplicas + 1` for each Go
deployment, including one full generation draining and one surge pod.
That peak drives `REPLICA_COUNT` for the [degraded limiter](horizontal-scaling.md)
and the SQL budget checks. Reserve migration, other applications and
administration connections **before** setting the two usable budgets.

| Example | PostgreSQL pool demand | CockroachDB pool demand |
| --- | ---: | ---: |
| Default monolith | 5 × 2 = 10 | 5 × 2 = 10 |
| [Split example](../../deploy/rugo/split.yaml) | 5 × 2 = 10 | 5 × 1 + 5 × 1 = 10 |

These are starting limits for a small rehearsal. Size pools from measured
waits before serving real traffic. Serialise rollouts, wait for draining
pods to exit and budget overlapping releases separately. Helm only checks
one release. Block further expansion on high database wait times, Redis
fallback, timeouts or exhausted worker resources. CPU alone cannot detect
a slow database. [Previous trials](../tests-docs/scaling-throughput-results.md)
show why more replicas on a constrained machine can make latency worse.

## Provision OKE separately

The [Terraform root](../../infra/oci/main.tf) creates a private basic OKE
cluster and one managed AMD64 worker pool. **It can incur charges.** The
default is one E4 Flex worker with two OCPUs and 16 GiB. Set capacity for
the maximum scheduled pods, system services and rollout overlap. Include
multiple workers across failure domains for availability. The HPA creates
pods within this fixed capacity. A cluster autoscaler, network, database
servers, Redis, TLS issuance and DNS remain operator-managed.

1. Use an OCI profile with least-privilege permissions, a secured remote
   Terraform backend with locking, and an operator host with private access
   to the API endpoint. Keep state and credentials outside the repository.
2. Supply an existing VCN with regional subnets for the private control
   plane, private workers, private VCN-native pods and the intended edge.
   Follow Oracle's [OKE network requirements](https://docs.oracle.com/en-us/iaas/Content/ContEng/Concepts/contengnetworkconfig.htm)
   for routes, security lists, NLB health checks, worker egress, service
   gateway and NAT. Reserve pod IP capacity. Ensure service CIDRs are
   disjoint from every connected network. Terraform checks the four subnets.
3. Choose supported Kubernetes and regional worker image versions with
   `oci ce cluster-options get --cluster-option-id all` and
   `oci ce node-pool-options get --node-pool-option-id all`. Set inputs in
   ignored `infra/oci/terraform.tfvars` using your tenancy's values.

```hcl
region               = "us-ashburn-1"
compartment_id       = "<compartment OCID>"
vcn_id               = "<VCN OCID>"
kubernetes_version   = "<supported vX.Y.Z>"
node_image_id        = "<matching OKE AMD64 image OCID>"
availability_domains = ["<tenancy-specific AD name>"]
subnets = {
  endpoint = "<private endpoint subnet OCID>"
  workers  = "<private worker subnet OCID>"
  pods     = "<private pod subnet OCID>"
  edge     = "<regional load balancer subnet OCID>"
}
```

From the repository root, review a saved plan before any future apply.

```bash
terraform -chdir=infra/oci init -lockfile=readonly
terraform -chdir=infra/oci validate
terraform -chdir=infra/oci plan -out=oke.tfplan
terraform -chdir=infra/oci show oke.tfplan
```

After approval of the plan and cost, apply and write a dedicated kubeconfig.

```bash
terraform -chdir=infra/oci apply oke.tfplan
export KUBECONFIG="$HOME/.kube/rugo-oke"
oci ce cluster create-kubeconfig --cluster-id "$(terraform -chdir=infra/oci output -raw cluster_id)" \
  --file "$KUBECONFIG" --token-version 2.0.0 --kube-endpoint PRIVATE_ENDPOINT
kubectl get nodes
```

## Prepare dependencies

- Install a supported Metrics Server and verify `kubectl top pods -A`.
  Use trusted kubelet certificates. Confirm CoreDNS uses
  `kube-dns.kube-system.svc.cluster.local` and install an OKE-compatible
  NetworkPolicy engine for the chosen CNI. Test enforcement before
  trusting forwarded IPs. Reserve the namespace for Rugo, restrict pod
  creation and review any additive network policies.
- Use private, separately backed-up PostgreSQL and CockroachDB endpoints
  with validated TLS. Restore and verify the datasets first. Apply
  `/app/migrate up` and `go run ./services/user/cmd/learning-setup up`
  once from the matching release using migration credentials. The latter
  seeds typing-v4. Check counts and read visibility before starting pods.
  Avoid migrating from the API. Keep existing keys, issuer, audiences,
  session settings and Cognito configuration during the move.
- Prepare a dedicated Redis with authentication, TLS and no eviction.
  Keep a single shared coordination service per environment. Review
  [replica operations](horizontal-scaling.md) for fallback and revocation.
- Create namespace `rugo`, provision the following Secrets from the
  environment's secret manager, and configure registry access for private
  images. Use projected credentials or a secret sync controller. Keep raw
  values out of Helm arguments, Terraform and Git.

| Secret | Keys |
| --- | --- |
| `rugo-core` | Existing API environment, including `DATABASE_URL`, `LEARNING_DATABASE_URL`, `JWT_PRIVATE_KEY`, `OUTBOX_ENCRYPTION_KEY`, signing metadata, SMTP and optional identity-provider settings |
| `rugo-redis` | `REDIS_URL` |
| `rugo-api-tls` | Kubernetes TLS Secret for the API hostname, with full chain and private key |
| `rugo-courses` | Split only. A separate `LEARNING_DATABASE_URL` for a login with CONNECT, schema USAGE and SELECT only on course_editions, chapters, levels and level_examples |

## Deploy and verify

Set `API_IMAGE` to the immutable, pullable AMD64 release image including
its tag or digest. Set `APP_ORIGIN` to the browser origin with HTTPS and
no trailing slash. Start with the cluster-only Service.

```bash
options=(--namespace rugo --set-string "image=${API_IMAGE:?}" \
  --set-string "appOrigin=${APP_ORIGIN:?}" \
  --set-string "proxyCIDR=$(terraform -chdir=infra/oci output -raw trusted_pod_cidr)")
helm upgrade --install rugo deploy/rugo "${options[@]}" --wait --timeout 8m
kubectl -n rugo get deployments,services,hpa
kubectl -n rugo port-forward service/rugo-edge 18443:443
```

Check `/healthz`, `/v1/courses/current` and authenticated lesson saves
through the forwarded port using the certificate hostname. Inspect
`/readyz` on each backend privately. Confirm an unrelated pod cannot
reach port 3001. Monitor individual HPA targets, SQL pool waits and
Redis fallback. The public gateway blocks internal routes and metrics.
The API metrics listener defaults to loopback. Use a local collector or
a dedicated scrape policy and listener if exporting metrics.

For an internal NLB, repeat the install command with
`--set edge.exposure=internal --set-string "edge.subnetID=$(terraform -chdir=infra/oci output -raw edge_subnet_id)"`.
A public NLB requires an appropriate public subnet and explicit
`edge.exposure=public`. Review the OCI listener and security rules before
DNS cutover. The NLB preserves source addresses and passes TCP to NGINX.
Verify real client IP diversity and spoofed headers before traffic.
Roll the edge deployment on certificate renewal and restart consumers on
environment-secret rotation.

## Split and roll back

Stage a **separate release** using the same options and
`-f deploy/rugo/split.yaml`. Use a separate hostname or load balancer and
keep capacity for both releases. Avoid changing mode in place. Old and new
NGINX pods could otherwise disagree with core about course ownership.
Verify login, refresh, replay, privacy changes and fresh leaderboards across
replicas. Shift traffic only after readiness, metrics, cookies and load
tests pass. For rollback, shift traffic back to the previous healthy
release, wait for connections to drain and then retire the unused release.
Ensure the NLB has been removed before deleting any supporting cluster.

Service separation and [optional attempt sharding](../tests-docs/cockroach-sharding.md)
are independent changes. No scaling event can rewrite a database or
trigger a topology switch.
