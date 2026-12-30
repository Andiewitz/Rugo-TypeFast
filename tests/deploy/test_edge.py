"""Exercise the rendered gateway with Docker DNS standing in for CoreDNS."""
from pathlib import Path
import os
import subprocess
import tempfile
import time
import unittest
import uuid

from test_chart import container, render


def command(*args):
    return subprocess.check_output(args, text=True).strip()


class Edge(unittest.TestCase):
    def test_only_the_gateway_can_reach_the_backends(self):
        objects = render(split=True)
        labels = objects["Deployment", "trial-edge"]["spec"]["template"]["metadata"]["labels"]
        for name in ("trial-api", "trial-courses"):
            policy = objects["NetworkPolicy", name]["spec"]
            self.assertEqual(policy["ingress"], [{
                "from": [{"podSelector": {"matchLabels": labels}}],
                "ports": [{"port": 3001, "protocol": "TCP"}]
            }])
            self.assertEqual(objects["Service", name]["spec"]["clusterIP"], "None")
        self.assertEqual(objects["Service", "trial-edge"]["spec"]["type"], "ClusterIP")

    def test_nlb_is_opt_in_with_preserved_client_ip(self):
        self.assertIn("edge.subnetID", render("edge.exposure=public", invalid=True))
        for mode in ("public", "internal"):
            objects = render(f"edge.exposure={mode}", "edge.subnetID=sample")
            svc = objects["Service", "trial-edge"]
            self.assertEqual(svc["spec"]["type"], "LoadBalancer")
            self.assertEqual(svc["spec"]["externalTrafficPolicy"], "Local")
            annotations = svc["metadata"]["annotations"]
            prefix = "oci-network-load-balancer.oraclecloud.com/"
            self.assertEqual(annotations[prefix + "internal"], str(mode == "internal").lower())
            self.assertEqual(annotations[prefix + "is-preserve-source"], "true")

    def test_monolith_has_no_course_dns_dependency(self):
        mono = render()["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
        self.assertNotIn("trial-courses.", mono)
        self.assertEqual(mono.count("proxy_pass http://api;"), 4)

    def test_short_read_deadlines_follow_the_actual_course_backend(self):
        for split, role in ((True, "courses"), (False, "api")):
            with self.subTest(role=role):
                cfg = render(f"{role}.minReplicas=2", split=split)
                text = cfg["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
                self.assertIn("proxy_read_timeout 800ms;", text)
                self.assertEqual("proxy_read_timeout 4s;" in text, not split)
                self.assertIn("proxy_next_upstream off;", text)
                self.assertEqual(text.count("proxy_next_upstream_tries 2;"), 3)
                self.assertNotIn("non_idempotent", text)
        basic = render()["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
        self.assertNotIn("proxy_read_timeout 800ms;", basic)


@unittest.skipUnless(os.getenv("RUGO_TEST_NGINX") == "1", "requires Docker, OpenSSL and curl")
class LiveGateway(unittest.TestCase):
    def setUp(self):
        self.objects = render("api.minReplicas=2", "courses.minReplicas=2", split=True)
        self.image = container(self.objects, "trial-edge")["image"]
        self.network = "rugo-test-" + uuid.uuid4().hex[:10]
        command("docker", "network", "create", self.network)
        self.addCleanup(command, "docker", "network", "rm", self.network)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.path = Path(temp.name)
        tls = self.path / "tls"
        tls.mkdir()
        tls.chmod(0o755)
        command("openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
                "-nodes", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                "-days", "1", "-keyout", tls / "tls.key", "-out", tls / "tls.crt")
        (tls / "tls.crt").chmod(0o644)
        (tls / "tls.key").chmod(0o644)  # Ephemeral key inside a 0700 test directory.

    def start(self, name, config, *args):
        filename = self.path / f"{name}.conf"
        filename.write_text(config)
        filename.chmod(0o644)
        cid = command("docker", "run", "-d", "--user", "101", "--cap-drop=ALL",
                      "--read-only", "--tmpfs", "/tmp", "--network", self.network,
                      "-v", f"{filename}:/etc/nginx/nginx.conf:ro", *args,
                      "--entrypoint", "nginx", self.image, "-g", "daemon off;")
        self.addCleanup(command, "docker", "rm", "-f", cid)
        if command("docker", "inspect", "-f", "{{.State.Running}}", cid) != "true":
            self.fail(command("docker", "logs", cid))
        return cid

    def backend(self, role, name):
        conf = """pid /tmp/nginx.pid;
error_log /dev/stderr;
events {}
http {
  log_format test '$request_method $request_uri';
  access_log /dev/stdout test;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  scgi_temp_path /tmp/scgi;
  uwsgi_temp_path /tmp/uwsgi;
  server {
    listen 3001;
    location = /v1/temporary { return STATUS 'NAME'; }
    location = /v1/limited { return 429; }
    location = /v1/progress/completions { return 503; }
    location / {
      return 200 'NAME|$http_authorization|$http_cookie|$http_x_forwarded_for|$http_forwarded|$request_uri';
    }
  }
}"""
        status = "503" if name == "a" else "200"
        return self.start(name, conf.replace("NAME", name).replace("STATUS", status),
                          "--network-alias", f"trial-{role}.stage.svc.cluster.local")

    def gateway(self):
        config = self.objects["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
        self.edge = self.start("edge", config.replace("kube-dns.kube-system.svc.cluster.local", "127.0.0.11"),
                               "-v", f"{self.path}/tls:/etc/rugo/tls:ro", "-p", "127.0.0.1::8443")
        self.port = command("docker", "port", self.edge, "8443/tcp").split(":")[-1]

    def request(self, uri, method="GET"):
        return command("curl", "--silent", "--show-error", "--max-time", "6",
                       "--cacert", self.path / "tls/tls.crt", "--request", method,
                       "-H", "Authorization: Bearer test", "-H", "Cookie: sid=test",
                       "-H", "X-Forwarded-For: 192.0.2.1", "-H", "Forwarded: for=192.0.2.1",
                       "-w", "|%{http_code}", f"https://127.0.0.1:{self.port}{uri}")

    def wait_for(self, expected):
        until = time.monotonic() + 20
        while time.monotonic() < until:
            if self.request("/v1/progress").startswith(expected + "|"):
                return
            time.sleep(.35)
        self.fail(command("docker", "logs", self.edge))

    def test_tls_and_dynamic_replicas(self):
        first = self.backend("api", "a")
        self.backend("courses", "reader")
        self.gateway()
        self.wait_for("a")
        self.assertIn("a|Bearer test|sid=test|", self.request("/v1/profile"))
        public = self.request("/v1/courses/current?x=1")
        self.assertTrue(public.startswith("reader|||"), public)
        self.assertNotIn("192.0.2.1", public)
        self.assertTrue(public.endswith("||/v1/courses/current?x=1|200"), public)
        for uri in ("/metrics", "/internal/v1/authz/check", "/readyz"):
            self.assertTrue(self.request(uri).endswith("|404"))
        self.backend("api", "b")
        self.wait_for("b")
        self.wait_for("a")
        # No graceful drain or sleep for DNS convergence.
        command("docker", "kill", first)
        for _ in range(8):
            self.assertTrue(self.request("/v1/progress").startswith("b|"))

    def test_read_can_change_peers_but_writes_and_limits_never_replay(self):
        bad = self.backend("api", "a")
        good = self.backend("api", "b")
        self.backend("courses", "reader")
        self.gateway()
        self.wait_for("a")
        self.wait_for("b")
        self.assertTrue(self.request("/v1/limited").endswith("|429"))
        methods = ("POST", "PATCH", "DELETE", "PUT")
        for verb in methods:
            outcome = self.request("/v1/progress/completions", verb)
            self.assertTrue(outcome.endswith("|503"), outcome)
        # Both peers returned the same 503 for writes. The count, not
        # the final response, proves no write was sent a second time.
        seen = []
        for cid in (bad, good):
            seen.extend(command("docker", "logs", cid).splitlines())
        for verb in methods:
            self.assertEqual(seen.count(f"{verb} /v1/progress/completions"), 1)
        self.assertEqual(seen.count("GET /v1/limited"), 1)
        for _ in range(6):
            self.assertEqual(self.request("/v1/temporary"), "b|200")
        self.assertIn("upstream=503, 200", command("docker", "logs", self.edge))
