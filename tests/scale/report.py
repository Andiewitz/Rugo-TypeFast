"""Export normalized k6 samples and per-process server counters as CSV."""
import csv
import json
from pathlib import Path
import re
import sys

from capacity import passed

# All counters reset when lab.sh restarts each API. They include warmup and
# in-flight requests canceled on shutdown, unlike the k6 measurement window.
counters = {
    "league_pages": 'league_pages_total{result="read"}',
    "league_joins": 'league_pages_total{result="joined"}',
    "learning_wait_s": 'pool_wait_seconds_total{database="learning"}',
    "identity_wait_s": 'pool_wait_seconds_total{database="identity"}',
    "fallback_allowed": 'limit_decisions_total{mode="fallback",result="allowed"}',
    "fallback_denied": 'limit_decisions_total{mode="fallback",result="denied"}',
    "normal_denied": 'limit_decisions_total{mode="normal",result="denied"}',
    "serialization_retries": 'serialization_retries_total',
}


def metrics(folder, replicas):
    totals = dict.fromkeys(counters, 0.0)
    for i in range(1, replicas + 1):
        values = {}
        for line in (folder / f"metrics-{i}.txt").read_text().splitlines():
            if line.startswith("rugo_user_"):
                name, value = line.split()[:2]
                values[name.removeprefix("rugo_user_")] = float(value)
        # Counter vectors for joined reads may be absent until the first hit.
        for field, name in counters.items():
            if name not in values and field not in ("league_joins", "league_pages"):
                raise ValueError(f"{folder} API {i} missing {name}")
            totals[field] += values.get(name, 0)
    return {name: round(value, 4) for name, value in totals.items()}


def rows(root):
    for folder in root.iterdir():
        match = re.fullmatch(r"(run|soak)-(1|2|4)-(\d+)", folder.name)
        if not match or not folder.is_dir():
            continue
        phase, count, users = match.groups()
        count, users = int(count), int(users)
        seconds = 180 if phase == "run" else 900
        ok = passed(folder, users, seconds)
        data = json.loads((folder / "result.json").read_text())
        yield dict(phase=phase, replicas=count, learners=users, seconds=seconds,
                   requests=data["requests"], rps=round(data["requests"] / seconds, 2),
                   p95_ms=round(data["ms"]["p(95)"], 2), p99_ms=round(data["ms"]["p(99)"], 2),
                   error_pct=round(100 * data["errors"], 5),
                   correct_pct=round(100 * data["correct"], 5),
                   passed=ok, **metrics(folder, count))


def report(root, output):
    ordered = sorted(rows(root), key=lambda r: (r["phase"], r["replicas"], r["learners"]))
    if not ordered:
        raise ValueError(f"No campaign windows in {root}")
    writer = csv.DictWriter(output, fieldnames=ordered[0].keys())
    writer.writeheader()
    writer.writerows(ordered)


if __name__ == "__main__":
    report(Path(sys.argv[1]), sys.stdout)
