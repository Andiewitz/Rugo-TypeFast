"""Bounded HTTPS traffic through the local kind gateway only."""
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPSConnection
import ssl
import sys
import time


def exercise(tls, deadline):
    client = HTTPSConnection("127.0.0.1", 18443, context=tls, timeout=5)
    try:
        while time.monotonic() < deadline:
            client.request("GET", "/v1/courses/current")
            response = client.getresponse()
            response.read()
            # Keep production rate limiting active during the exercise.
            if response.status not in (200, 429):
                raise RuntimeError(f"Unexpected HTTP {response.status}")
            time.sleep(.005)
    finally:
        client.close()


if __name__ == "__main__":
    ctx = ssl.create_default_context(cafile=sys.argv[1])
    stop = time.monotonic() + 190
    with ThreadPoolExecutor(max_workers=6) as pool:
        jobs = [pool.submit(exercise, ctx, stop) for _ in range(6)]
        for job in jobs:
            job.result()
