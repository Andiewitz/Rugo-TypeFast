"""Run the two-monolith check with independent simultaneous readiness probes.

Use from the repository root with the disposable stores and binaries created
by prepare.sh. Only the loopback probe endpoints are ever called directly.
"""
from concurrent.futures import ThreadPoolExecutor
import argparse
import csv
import http.client
import json
import os
from pathlib import Path
import subprocess
import sys
import time

from capacity import passed
from budget import cpu_snapshot

WARMUP = 30
DURATION = 90


def ping(port):
    start = time.monotonic()
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=3)
    try:
        connection.request("GET", "/readyz")
        status = connection.getresponse().status
    except (OSError, http.client.HTTPException):
        status = 0
    finally:
        connection.close()
    return status, round((time.monotonic() - start) * 1000, 1)


def sample(process, folder, warmup=WARMUP, duration=DURATION):
    # result.tmp is opened immediately before k6 starts. The initial
    # seconds cover warmup. Never include an API startup or shutdown probe.
    while not (folder / "result.tmp").exists():
        if process.poll() is not None:
            raise RuntimeError("Lab exited before k6 started")
        time.sleep(.1)
    cpu = cpu_snapshot()
    origin = time.monotonic()
    with ThreadPoolExecutor(2) as pool, (folder / "pairs.csv").open("w") as output:
        writer = csv.writer(output, lineterminator="\n")
        writer.writerow(["elapsed_s", "a_status", "a_ms", "b_status", "b_ms"])
        while process.poll() is None:
            start = time.monotonic()
            elapsed = start - origin
            if elapsed >= warmup + duration:
                break
            a, b = pool.map(ping, (15801, 15802))
            if elapsed >= warmup:
                writer.writerow([round(elapsed, 2), *a, *b])
                output.flush()
            remaining = warmup + duration - (time.monotonic() - origin)
            time.sleep(max(0, min(remaining, 3 - (time.monotonic() - start))))
    end = cpu_snapshot()
    if cpu and end:
        (folder / "cpu.json").write_text(json.dumps([cpu, end]))


def summarize(folder, learners, view):
    good = passed(folder, learners, DURATION)
    result = json.loads((folder / "result.json").read_text())
    if result.get("leagueView", "board") != view:
        raise ValueError("Gameplay used a different league view")
    with (folder / "pairs.csv").open() as stream:
        pairs = list(csv.DictReader(stream))
    if not pairs:
        raise ValueError("Missing paired probes")
    both = sum(row["a_status"] != "200" and row["b_status"] != "200" for row in pairs)
    lost = sum(row[key] == "0" for row in pairs for key in ("a_status", "b_status"))
    return dict(gameplay_passed=good, pairs=len(pairs), both_unavailable=both,
                transport_errors=lost, league_view=view)


def run(folder, learners, view):
    # A fresh folder prevents a stale result.tmp from starting the clock.
    folder.mkdir(mode=0o700)
    env = dict(os.environ, LEAGUE_VIEW=view, LAB_LAYOUT="monolith",
               SECONDS_RUN=str(DURATION), WARMUP=str(WARMUP))
    command = ["tests/scale/lab.sh", str(folder), "2", str(learners)]
    with subprocess.Popen(command, env=env) as process:
        try:
            sample(process, folder)
            code = process.wait()
        finally:
            if process.poll() is None:
                process.terminate()
    if code not in (0, 99):
        raise RuntimeError(f"Lab exited with {code}")
    summary = summarize(folder, learners, view)
    print(json.dumps(summary))
    if summary["both_unavailable"] or not summary["gameplay_passed"]:
        return 99
    return code


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--learners", type=int, default=1250)
    parser.add_argument("--view", choices=["board", "standing"], default="board")
    args = parser.parse_args()
    if args.learners < 1:
        parser.error("learners must be positive")
    sys.exit(run(args.folder, args.learners, args.view))
