"""Verify both the surviving data path and pod replacement in tests/deploy/kind.sh."""
import base64
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

from diagnostics import annotate


def kubectl(*args):
    return subprocess.check_output(["kubectl", "--request-timeout=15s", *args], text=True)


def ready_pair(role, survivor=None, removed=None):
    """Require exactly two ready, published endpoints on separate workers."""
    deadline = time.monotonic() + 100
    while time.monotonic() < deadline:
        labels = f"app.kubernetes.io/instance=trial,app.kubernetes.io/component={role}"
        pods = json.loads(kubectl("get", "pods", "-l", labels, "-o", "json"))["items"]
        endpoints = json.loads(kubectl("get", "endpointslices", "-l",
                                       f"kubernetes.io/service-name=trial-{role}", "-o", "json"))
        ready = {ep["targetRef"]["uid"] for group in endpoints["items"]
                 for ep in group.get("endpoints", []) if ep["conditions"].get("ready")}
        live = [p for p in pods if p["metadata"]["uid"] in ready
                and not p["metadata"].get("deletionTimestamp")]
        nodes = {p["spec"]["nodeName"] for p in live}
        if (len(ready) == len(live) == len(nodes) == 2 and removed not in ready
                and (survivor is None or survivor in ready)):
            return live
        time.sleep(2)
    raise RuntimeError(f"{role}: expected two ready endpoints on separate nodes, got {ready} on {nodes}")


def timestamp():
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def routed_to(role, pod, route, expected, since):
    # /healthz and /edge-health probes cannot satisfy the application check.
    if role == "edge":
        target = ["pod/" + pod["metadata"]["name"]]
    else:
        target = ["-l", "app.kubernetes.io/instance=trial,app.kubernetes.io/component=edge"]
    logs = kubectl("logs", *target, "--tail=-1", "--since-time=" + since)
    address = pod["status"]["podIP"] + ":3001"
    for line in logs.splitlines():
        if f"GET {route} {expected} " not in line:
            continue
        # Log fields list upstreams in attempt order. Count only the last one.
        if role == "edge" or line.split(" upstream=")[0].endswith(address):
            return True
    return False


def check_samples(statuses, expected, role):
    # Allow a broken connection at the instant of loss. No hidden HTTP
    # retries in this client. Reject unexpected auth/rate-limit outcomes.
    if len(statuses) != 40 or statuses[:12] != [expected] * 12:
        raise RuntimeError(f"{role}: unhealthy baseline or incomplete run {statuses}")
    misses = [code for code in statuses if code != expected]
    if (len(misses) > 3 or any(code not in (0, 502, 503, 504) for code in misses)
            or statuses[-12:] != [expected] * 12):
        raise RuntimeError(f"{role}: continuity check failed {statuses}")
    return len(misses)


def drill(role, cert):
    route, expected = ("/v1/progress", 401) if role == "api" else ("/v1/courses/current", 200)
    victim, survivor = ready_pair(role)
    started = timestamp()
    cmd = ["kubectl", "--request-timeout=60s", "exec", "-i", "observer", "--",
           "python3", "-u", "-", cert, route]
    with Path(__file__).with_name("gateway_probe.py").open() as probe:
        with subprocess.Popen(cmd, stdin=probe, stdout=subprocess.PIPE, text=True) as client:
            statuses = []
            for line in client.stdout:
                statuses.append(int(line))
                if len(statuses) != 12:
                    continue
                if statuses != [expected] * 12:
                    raise RuntimeError(f"{role}: initial traffic failed {statuses}")
                # Either peer may be selected by the Service. Remove a peer
                # that actually served traffic, irrespective of list order.
                if not routed_to(role, victim, route, expected, started):
                    victim, survivor = survivor, victim
                    if not routed_to(role, victim, route, expected, started):
                        raise RuntimeError(f"{role}: no baseline upstream log for {route}")
                # Force deletion bypasses preStop and the voluntary eviction path.
                kubectl("delete", "pod", victim["metadata"]["name"],
                        "--grace-period=0", "--force", "--wait=false")
                deleted = timestamp()
            if client.wait() != 0:
                raise RuntimeError(f"{role}: probe exited abnormally")
    misses = check_samples(statuses, expected, role)
    if not routed_to(role, survivor, route, expected, deleted):
        raise RuntimeError(f"{role}: no evidence of traffic reaching the surviving pod")
    ready_pair(role, survivor["metadata"]["uid"], victim["metadata"]["uid"])
    return f"| {role} | {len(statuses)} | {misses} | yes | yes |"


def main(cluster, cert_file):
    # Never use the operator's current context for this destructive drill.
    if not re.fullmatch(r"rugo-[0-9]+", cluster):
        raise ValueError("expected the ephemeral kind cluster name")
    local = subprocess.check_output(["kind", "get", "kubeconfig", "--name", cluster])
    if not local.strip():
        raise RuntimeError("missing kind credentials")
    config = cert_file.parent / "failover.kubeconfig"
    config.write_bytes(local)
    os.environ["KUBECONFIG"] = str(config)
    if kubectl("config", "current-context").strip() != f"kind-{cluster}":
        raise RuntimeError("unexpected cluster context")
    cert = base64.b64encode(cert_file.read_bytes()).decode()
    for role in ("api", "courses", "edge"):
        ready_pair(role)
    # Allow discovery of the second pod before injecting any failures.
    time.sleep(8)
    report = ["## Sudden pod loss", "", "| Role | Requests | Misses | Survivor served | Pair restored |",
              "| --- | ---: | ---: | --- | --- |"]
    for role in ("api", "courses", "edge"):
        result = drill(role, cert)
        annotate("notice", f"Role, requests, misses, survivor served, pair restored {result}")
        report.append(result)
    if target := os.environ.get("GITHUB_STEP_SUMMARY"):
        with open(target, "a") as summary:
            print("\n".join(report), file=summary)


if __name__ == "__main__":
    try:
        main(sys.argv[1], Path(sys.argv[2]))
    except RuntimeError as exc:
        annotate("error", exc)
        raise
    except subprocess.CalledProcessError as exc:
        annotate("error", f"{exc.cmd[0]} {exc.cmd[1]} exited with status {exc.returncode}")
        raise
    except Exception as exc:
        annotate("error", f"{type(exc).__name__} in the pod failover drill")
        raise
