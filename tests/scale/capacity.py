"""Search and verify the sustainable load of an isolated capacity lab.

Run from the repository root. Keep logs outside the repository. Existing
results in that directory resume a campaign on the same build and machine.
"""
import json
import os
from pathlib import Path
import subprocess
import sys

stages = [1, 10, 25, 50, 100, 250, 500, 1000, 2000, 5000]


def passed(folder, users, seconds):
    data = json.loads((folder / "result.json").read_text())
    if data["seconds"] != seconds or data["learners"] != users or not data["requests"]:
        raise RuntimeError(f"Unexpected or missing samples at {folder}")
    # k6 reports a failed SLO as an error and exits with 99. This is an
    # expected upper bound. Only generator errors invalidate the stage.
    for line in (folder / "k6.log").read_text().splitlines():
        if 'level=error' in line and 'msg="thresholds on metrics ' not in line:
            raise RuntimeError(f"Generator error at {folder}")
    return (data["ms"]["p(95)"] < 500 and data["ms"]["p(99)"] < 1000
            and data["errors"] < 0.01 and data["correct"] > 0.99)


def stage(root, replicas, users, seconds=180):
    name = "run" if seconds == 180 else "soak"
    folder = root / f"{name}-{replicas}-{users}"
    result = folder / "result.json"
    if not result.exists() or not result.stat().st_size:
        print("Starting", folder, flush=True)
        process = subprocess.run(
            ["tests/scale/lab.sh", str(folder), str(replicas), str(users)],
            env=dict(os.environ, SECONDS_RUN=str(seconds), WARMUP="30"),
        )
        if process.returncode not in (0, 99):
            raise RuntimeError(f"Lab failed at {folder}: {process.returncode}")
    return passed(folder, users, seconds)


def search(root, replicas, ceiling, start=1):
    low = 0
    passing = []
    # A known baseline lets a follow-up search skip tiny stages. Start is
    # always tested, and a miss there still searches all the way down.
    for high in sorted({n for n in stages if start <= n <= ceiling} | {start, ceiling}):
        if not stage(root, replicas, high):
            break
        low = high
        passing.append(low)
    # Narrow the first failure to within 10% or one learner.
    while high - low > max(1, low // 10):
        mid = (high + low) // 2
        if stage(root, replicas, mid):
            low = mid
            passing.append(low)
        else:
            high = mid
    print("Replica count", replicas, "highest passing stage", low, flush=True)
    return [(n, replicas) for n in passing]


def campaign(root, ceiling, start=1):
    if not 1 <= start <= ceiling <= 65535:
        raise ValueError("Require 1 <= START_VUS <= MAX_VUS <= 65535")
    candidates = []
    for count in (1, 2, 4):
        candidates.extend(search(root, count, ceiling, start))
    for users, count in sorted(candidates, reverse=True):
        if stage(root, count, users, 900):
            print("Sustained", users, "learners on", count, "replicas", flush=True)
            return
    raise RuntimeError("No passing confirmation run")


if __name__ == "__main__":
    campaign(Path(sys.argv[1]).resolve(), int(os.environ.get("MAX_VUS", "10000")),
             int(os.environ.get("START_VUS", "1")))
