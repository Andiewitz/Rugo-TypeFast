"""Summarize the test topology without emitting configuration or secrets."""
from collections import Counter
import json
import sys


def summary(items):
    endpoints = Counter()
    pending = Counter()
    lines = []
    for item in items:
        metadata = item["metadata"]
        name = metadata["name"]
        kind = item["kind"]
        status = item.get("status", {})
        if kind == "Deployment":
            desired = item["spec"].get("replicas", 1)
            ready = status.get("readyReplicas", 0)
            lines.append(f"{name} ready {ready}/{desired}")
        elif kind == "HorizontalPodAutoscaler":
            current = status.get("currentReplicas", "?")
            desired = status.get("desiredReplicas", "?")
            lines.append(f"{name} HPA {current} -> {desired}")
        elif kind == "EndpointSlice":
            service = metadata["labels"]["kubernetes.io/service-name"]
            if service.startswith("trial-"):
                endpoints[service] += sum(
                    ep["conditions"].get("ready") is True for ep in item.get("endpoints", []))
        elif kind == "Pod":
            for c in status.get("containerStatuses", []):
                if not c["ready"]:
                    reason = c["state"].get("waiting", {}).get("reason", "not ready")
                    pending[reason] += 1
    lines.extend(f"{name} endpoints {count}" for name, count in endpoints.items())
    lines.extend(f"{reason} x{count}" for reason, count in pending.items())
    return " / ".join(sorted(lines)) or "No objects found"


def annotate(level, message):
    safe = str(message).replace("%", "%25").replace("\n", "%0A").replace("\r", "%0D")
    print(f"::{level}::{safe}", flush=True)


if __name__ == "__main__":
    annotate("warning", summary(json.load(sys.stdin)["items"]))
