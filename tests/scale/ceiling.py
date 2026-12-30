"""Search fixed lesson arrivals on two loopback API processes.

The first miss brackets a short-run boundary. Only a separate longer run
can qualify a candidate. No assumption that a single pass is repeatable.
"""
import argparse
import csv
import json
import os
from pathlib import Path
import subprocess
import sys

from paired import sample

ROUTES = ("lesson", "save", "progress", "standing", "profile")


def summarize(folder, rate, warmup, duration, code):
    if code not in (0, 99):
        raise RuntimeError(f"Lab exited with {code} at {folder}")
    for line in (folder / "k6.log").read_text().splitlines():
        if 'level=error' in line and 'msg="thresholds on metrics ' not in line:
            raise RuntimeError(f"Generator error at {folder}")
    data = json.loads((folder / "result.json").read_text())
    ledger = json.loads((folder / "ledger.json").read_text())
    expected = (duration + warmup) * rate
    if (data["rate"], data["duration"], data["warmup"], data["accounts"],
            data["offered"], ledger["Expected"]) != (
            rate, duration, warmup, rate * 30, expected, expected):
        raise ValueError(f"Different workload at {folder}")
    with (folder / "pairs.csv").open() as stream:
        pairs = list(csv.DictReader(stream))
    if len(pairs) < duration // 3 - 1 or not pairs:
        raise ValueError(f"Incomplete readiness samples at {folder}")
    failures = []
    if data["dropped"] or data["started"] != expected or data["finished"] != expected:
        failures.append("arrivals")
    if (ledger["Matched"] != expected or ledger["Missing"] or ledger["Unexpected"]
            or ledger["Inconsistent"]):
        failures.append("ledger")
    unavailable = sum(p["a_status"] != "200" or p["b_status"] != "200" for p in pairs)
    if unavailable:
        failures.append("readiness")
    if data["errors"] >= .01 or data["valid"] <= .99:
        failures.append("responses")
    workers = data.get("workers", min(384, max(32, 3 * rate)))
    row = dict(rate=rate, workers=workers, warmup=warmup, seconds=duration, offered=expected,
               started=data["started"], finished=data["finished"], dropped=data["dropped"],
               matched=ledger["Matched"], missing=ledger["Missing"], unexpected=ledger["Unexpected"],
               inconsistent=ledger["Inconsistent"], pairs=len(pairs), unhealthy_pairs=unavailable,
               errors=round(data["errors"], 6), valid=round(data["valid"], 6))
    for name in ("all", *ROUTES):
        stats = data["ms"] if name == "all" else data["byRoute"][name]
        p95, p99 = stats["p(95)"], stats["p(99)"]
        if p95 >= 500 or p99 >= 1000 or stats.get("invalid", 0) >= .01:
            failures.append(name)
        row[name + "_p95_ms"] = round(p95, 2)
        row[name + "_p99_ms"] = round(p99, 2)
    if code and not failures:
        failures.append("threshold")
    row["cycle_p95_ms"] = round(data["cycle"]["p(95)"], 2)
    row["result"] = "+".join(failures) or "pass"
    return row


def run(folder, rate, warmup, duration):
    folder.mkdir(mode=0o700)
    env = dict(os.environ, LAB_LAYOUT="monolith", CYCLES_PER_SECOND=str(rate),
               WARMUP=str(warmup), SECONDS_RUN=str(duration))
    command = ["tests/scale/lab.sh", str(folder), "2", str(rate * 30)]
    with subprocess.Popen(command, env=env, stdout=subprocess.DEVNULL) as process:
        try:
            sample(process, folder, warmup, duration)
            code = process.wait()
        finally:
            if process.poll() is None:
                process.terminate()
    return summarize(folder, rate, warmup, duration, code)


def search(stage, rates, resolution):
    low = 0
    passing = []
    for high in rates:
        if not stage(high, False):
            break
        low = high
        passing.append(low)
    while high - low > resolution or (not low and high > 1):
        mid = (high + low) // 2
        if stage(mid, False):
            low = mid
            passing.append(low)
        else:
            high = mid
    for rate in reversed(passing):
        if stage(rate, True):
            return rate
    return 0


def campaign(root, rates, resolution, seconds, confirm):
    root.mkdir(mode=0o700)
    report = root / "stages.csv"

    def stage(rate, long):
        name = ("confirm" if long else "step") + f"-{rate}"
        print("Starting", name, flush=True)
        row = run(root / name, rate, 30 if long else 10, confirm if long else seconds)
        with report.open("a") as output:
            writer = csv.DictWriter(output, fieldnames=list(row), lineterminator="\n")
            if output.tell() == 0:
                writer.writeheader()
            writer.writerow(row)
        print(name, row["result"], "p95", row["all_p95_ms"], "ms", flush=True)
        return row["result"] == "pass"

    confirmed = search(stage, rates, resolution)
    if confirmed:
        print("Highest confirmed candidate", confirmed, "cycles/second")
        return 0
    print("No confirmed candidate")
    return 99


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--rates", type=int, nargs="+", default=[10, 20, 40, 80, 160, 320, 640, 1000])
    parser.add_argument("--resolution", type=int, default=2)
    parser.add_argument("--seconds", type=int, default=30)
    parser.add_argument("--confirm", type=int, default=180)
    args = parser.parse_args()
    if (args.rates != sorted(set(args.rates)) or not 1 <= min(args.rates) <= max(args.rates) <= 1000
            or args.resolution < 1 or not 15 <= args.seconds < args.confirm <= 1770):
        parser.error("use increasing rates 1–1000, positive resolution and 15 <= seconds < confirm <= 1770")
    sys.exit(campaign(args.root, args.rates, args.resolution, args.seconds, args.confirm))
