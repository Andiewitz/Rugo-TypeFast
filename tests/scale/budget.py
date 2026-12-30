"""Read cumulative cgroup counters where the lab runs on Linux cgroup v2."""
from collections import Counter
import csv
import json
from pathlib import Path
import re
import sys
import time


def cpu_snapshot(root=Path("/sys/fs/cgroup")):
    try:
        quota, period = (root / "cpu.max").read_text().split()
        if quota == "max":
            return None
        stats = dict(line.split() for line in (root / "cpu.stat").read_text().splitlines())
        return dict(cores=int(quota) / int(period), clock=time.monotonic(),
                    cpu=int(stats["usage_usec"]), periods=int(stats["nr_periods"]),
                    throttled=int(stats["nr_throttled"]))
    except (KeyError, OSError, ValueError, ZeroDivisionError):
        return None


def cpu_usage(start, end):
    elapsed = end["clock"] - start["clock"]
    periods = end["periods"] - start["periods"]
    used = (end["cpu"] - start["cpu"]) / 1e6
    limited = end["throttled"] - start["throttled"]
    if (start["cores"] != end["cores"] or end["cores"] <= 0 or elapsed <= 0
            or periods <= 0 or used < 0 or not 0 <= limited <= periods):
        raise ValueError("Changed CPU budget or invalid sampling interval")
    return dict(cpu_cores=end["cores"], cpu_pct=round(100 * used / elapsed / end["cores"], 2),
                throttled_period_pct=round(100 * limited / periods, 2))


OPERATIONS = ("save", "snapshot", "profile", "league_totals", "league_page", "probe")
HOLD = re.compile(r'rugo_user_learning_phase_seconds_sum\{operation="(\w+)",phase="hold",'
                  r'result="\w+"\} (\S+)')


def holds(file):
    # Include canceled leases and all retries. Neither admission nor
    # acquisition occupies a checked-out slot.
    result = Counter()
    for line in file.read_text().splitlines():
        match = HOLD.fullmatch(line)
        if match:
            operation, seconds = match.groups()
            result[operation] += float(seconds)
    if set(result) != set(OPERATIONS):
        raise ValueError(f"Missing or unknown lease type at {file}")
    return result


def analyze(folder, cycles, passed):
    first, second = (holds(folder / f"metrics-{i}.txt") for i in (1, 2))
    a, b = sum(first.values()), sum(second.values())
    if not cycles or min(a, b) <= 0:
        raise ValueError("No completed cycles or learning leases")
    usage = dict(cpu_cores="", cpu_pct="", throttled_period_pct="")
    cpu = folder / "cpu.json"
    if cpu.exists():
        usage = cpu_usage(*json.loads(cpu.read_text()))
    row = dict(**usage, hold_a_s=round(a, 3), hold_b_s=round(b, 3))
    row.update({op + "_ms": round(1000 * (first[op] + second[op]) / cycles, 3)
                for op in OPERATIONS})
    # Two connections per process. One replica cannot borrow idle slots
    # from the other. Don't extrapolate from already failed work.
    row["total_ms"] = round(1000 * (a + b) / cycles, 3)
    row["pooled_bound"] = round(4 * cycles / (a + b), 2) if passed else ""
    row["busier_bound"] = round(2 * cycles / max(a, b), 2) if passed else ""
    row["cpu_projection"] = ""
    if passed and usage["cpu_pct"]:
        rate = json.loads((folder / "result.json").read_text())["rate"]
        row["cpu_projection"] = round(100 * rate / usage["cpu_pct"], 2)
    return row


def report(root, output):
    with (root / "stages.csv").open() as stream:
        writer = None
        for stage in csv.DictReader(stream):
            rate, duration = int(stage["rate"]), int(stage["seconds"])
            label = "confirm" if stage["warmup"] == "30" else "step"
            folder = root / f"{label}-{rate}"
            data = json.loads((folder / "result.json").read_text())
            if data["rate"] != rate or data["duration"] != duration or data["finished"] != int(stage["finished"]):
                raise ValueError(f"Campaign mismatch at {folder}")
            row = dict(stage=folder.name, cycles=data["finished"], result=stage["result"],
                       **analyze(folder, data["finished"], stage["result"] == "pass"))
            if writer is None:
                writer = csv.DictWriter(output, fieldnames=list(row), lineterminator="\n")
                writer.writeheader()
            writer.writerow(row)


if __name__ == "__main__":
    report(Path(sys.argv[1]), sys.stdout)
