"""Run inside the test cluster. Open a new TLS connection for each sample."""
import base64
from http.client import HTTPException, HTTPSConnection
import json
import ssl
import sys
import time


def request(context, route):
    connection = HTTPSConnection("trial-edge", context=context, timeout=3)
    try:
        connection.request("GET", route)
        response = connection.getresponse()
        body = response.read()
        if route == "/v1/courses/current" and response.status == 200:
            if len(json.loads(body)["chapters"]) != 13:
                raise ValueError("course response incomplete")
        return response.status
    except (HTTPException, OSError):
        return 0
    finally:
        connection.close()


if __name__ == "__main__":
    # The test CA is public. The gateway's private key stays in its Secret.
    tls = ssl.create_default_context(cadata=base64.b64decode(sys.argv[1]).decode())
    for _ in range(40):
        print(request(tls, sys.argv[2]), flush=True)
        time.sleep(.27)
