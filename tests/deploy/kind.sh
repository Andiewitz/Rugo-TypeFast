#!/usr/bin/env bash
# Run on a dedicated disposable runner. Never use the caller's kubeconfig.
set -euo pipefail
cd "$(dirname "$0")/../.."
umask 077
work=$(mktemp -d)
export KUBECONFIG="$work/kubeconfig"
name="rugo-$$"
lab=(docker compose -p "$name" -f tests/scale/compose.yaml)
cleanup() {
  if [[ -n ${load:-} ]]; then kill "$load" 2>/dev/null || true; fi
  if [[ -n ${forward:-} ]]; then kill "$forward" 2>/dev/null || true; fi
  if [[ -s $KUBECONFIG ]]; then
    kubectl get pods,hpa || true
    kubectl get events --field-selector type=Warning | tail -15 || true
  fi
  kind delete cluster --name "$name"
  "${lab[@]}" down -v
  docker image rm "rugo:$name" >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
# Two different worker hostnames exercise the production spread constraints.
kind create cluster --name "$name" --image kindest/node:v1.34.0 --wait 180s --config=- <<'YAML'
kind: Cluster
apiVersion: kind.x-k8s.io/v1alpha4
nodes:
  - role: control-plane
  - role: worker
  - role: worker
YAML
[[ $(kubectl config current-context) == "kind-$name" ]]

# The test kubelet uses a self-signed serving certificate.
curl -fsSL https://github.com/kubernetes-sigs/metrics-server/releases/download/v0.8.0/components.yaml -o "$work/metrics.yaml"
echo "ff64d1a13b9ac3b0635f0dd985815fb44c23eed4706c04e5db1daadf6bc0a83b  $work/metrics.yaml" | sha256sum -c
sed '/- --secure-port=10250/a\        - --kubelet-insecure-tls' "$work/metrics.yaml" | kubectl apply -f -
"${lab[@]}" up --wait -d
# Use the same disposable databases as the local capacity test.
for role in identity learning coordination; do
  cid=$("${lab[@]}" ps -q "$role")
  docker network connect kind "$cid"
  docker inspect -f '{{(index .NetworkSettings.Networks "kind").IPAddress}}' "$cid" >"$work/$role"
done
DATABASE_URL='postgres://postgres@127.0.0.1:15532/scale_test?sslmode=disable' go run ./services/user/cmd/migrate up
LEARNING_DATABASE_URL='postgres://root@127.0.0.1:26557/defaultdb?sslmode=disable' go run ./services/user/cmd/learning-setup up
"${lab[@]}" exec -T learning ./cockroach sql --insecure <<'SQL'
CREATE USER reader;
GRANT CONNECT ON DATABASE defaultdb TO reader;
GRANT USAGE ON SCHEMA public TO reader;
GRANT SELECT ON TABLE course_editions, chapters, levels, level_examples TO reader;
SQL
cat >"$work/core" <<KEYS
DATABASE_URL=postgres://postgres@$(cat "$work/identity"):5432/scale_test?sslmode=disable
LEARNING_DATABASE_URL=postgres://root@$(cat "$work/learning"):26257/defaultdb?sslmode=disable
JWT_PRIVATE_KEY=$(openssl rand -base64 32)
OUTBOX_ENCRYPTION_KEY=$(openssl rand -base64 32)
KEYS
kubectl create secret generic rugo-core --from-env-file="$work/core"
kubectl create secret generic rugo-courses --from-literal="LEARNING_DATABASE_URL=postgres://reader@$(cat "$work/learning"):26257/defaultdb?sslmode=disable"
kubectl create secret generic rugo-redis --from-literal="REDIS_URL=redis://$(cat "$work/coordination"):6379/0"
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -subj '/CN=localhost' \
  -addext 'subjectAltName=IP:127.0.0.1,DNS:trial-edge' -days 1 -keyout "$work/tls.key" -out "$work/tls.crt"
kubectl create secret tls rugo-api-tls --cert="$work/tls.crt" --key="$work/tls.key"
docker build -t "rugo:$name" .
kind load docker-image --name "$name" "rugo:$name"
kubectl rollout status -n kube-system deployment/metrics-server --timeout=120s

# Isolate the course HPA and lower its CPU request to keep the drill small.
helm install trial deploy/rugo -f deploy/rugo/split.yaml --wait --timeout 3m \
  --set image="rugo:$name" --set appOrigin=https://app.example \
  --set proxyCIDR=10.244.0.0/16 --set api.maxReplicas=1 --set edge.maxReplicas=1 \
  --set courses.cpuRequest=25m
kubectl port-forward service/trial-edge 18443:443 >"$work/port.log" 2>&1 &
forward=$!
url=https://127.0.0.1:18443
curl --retry 12 --retry-all-errors --retry-delay 2 -fsS --cacert "$work/tls.crt" \
  "$url/v1/courses/current" | jq -e '.chapters|length == 13'
[[ $(curl -sS --cacert "$work/tls.crt" -o /dev/null -w '%{http_code}' "$url/v1/progress") == 401 ]]
kubectl wait deployment/trial-courses --for=jsonpath='{.status.readyReplicas}'=1 --timeout=90s

# Shorten only the throwaway cluster's five-minute cooldown.
kubectl patch hpa trial-courses --type merge -p '{"spec":{"behavior":{"scaleDown":{"stabilizationWindowSeconds":45}}}}'
python3 tests/deploy/course_traffic.py "$work/tls.crt" &
load=$!
kubectl wait deployment/trial-courses --for=jsonpath='{.status.readyReplicas}'=2 --timeout=180s
kubectl get hpa
kill -0 "$load"
kill "$load"
wait "$load" || true
unset load
kubectl wait deployment/trial-courses --for=jsonpath='{.spec.replicas}'=1 --timeout=210s
kubectl rollout status deployment/trial-courses --timeout=120s
kubectl get hpa

# A port-forward follows just one pod. Probe through the actual Service
# from inside this disposable cluster for the failure and recovery drill.
kill "$forward"
wait "$forward" || true
unset forward
helm upgrade trial deploy/rugo --reset-values -f deploy/rugo/split.yaml \
  -f deploy/rugo/high-availability.yaml --wait --timeout 4m \
  --set image="rugo:$name" --set appOrigin=https://app.example \
  --set proxyCIDR=10.244.0.0/16 --set budgets.postgres=14,budgets.learning=14
kubectl run observer --image=python:3.13-alpine --restart=Never \
  --overrides='{"spec":{"automountServiceAccountToken":false,"securityContext":{"runAsUser":65532,"runAsNonRoot":true}}}' \
  --command -- sleep 600
kubectl wait pod/observer --for=condition=Ready --timeout=120s
python3 tests/deploy/pod_failover.py "$name" "$work/tls.crt"
