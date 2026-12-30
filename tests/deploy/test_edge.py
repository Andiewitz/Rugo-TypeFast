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
            self.assertEqual(annotations[prefix + "is-internal"], str(mode == "internal").lower())
            self.assertEqual(annotations[prefix + "is-preserve-source"], "true")

    def test_monolith_has_no_course_dns_dependency(self):
        mono = render()["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
        self.assertNotIn("trial-courses.", mono)
        self.assertEqual(mono.count("proxy_pass http://api;"), 3)


@unittest.skipUnless(os.getenv("RUGO_TEST_NGINX") == "1", "requires Docker, OpenSSL and curl")
class LiveGateway(unittest.TestCase):
    def test_tls_and_dynamic_replicas(self):
        objects = render(split=True)
        image = container(objects, "trial-edge")["image"]
        network = "rugo-test-" + uuid.uuid4().hex[:10]
        command("docker", "network", "create", network)
        self.addCleanup(command, "docker", "network", "rm", network)
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        path = Path(temp.name)
        tls = path / "tls"
        tls.mkdir()
        tls.chmod(0o755)
        command("openssl", "req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256",
                "-nodes", "-subj", "/CN=localhost", "-addext", "subjectAltName=IP:127.0.0.1",
                "-days", "1", "-keyout", tls / "tls.key", "-out", tls / "tls.crt")
        (tls / "tls.crt").chmod(0o644)
        (tls / "tls.key").chmod(0o644)  # Ephemeral key inside a 0700 test directory.

        def start(name, config, *args):
            filename = path / f"{name}.conf"
            filename.write_text(config)
            filename.chmod(0o644)
            cid = command("docker", "run", "-d", "--user", "101", "--cap-drop=ALL",
                          "--read-only", "--tmpfs", "/tmp", "--network", network,
                          "-v", f"{filename}:/etc/nginx/nginx.conf:ro", *args,
                          "--entrypoint", "nginx", image, "-g", "daemon off;")
            self.addCleanup(command, "docker", "rm", "-f", cid)
            if command("docker", "inspect", "-f", "{{.State.Running}}", cid) != "true":
                self.fail(command("docker", "logs", cid))
            return cid

        def backend(role, name):
            conf = """pid /tmp/nginx.pid;
error_log /dev/stderr;
events {}
http {
  access_log off;
  client_body_temp_path /tmp/client;
  proxy_temp_path /tmp/proxy;
  fastcgi_temp_path /tmp/fastcgi;
  scgi_temp_path /tmp/scgi;
  uwsgi_temp_path /tmp/uwsgi;
  server {
    listen 3001;
    return 200 'NAME|$http_authorization|$http_cookie|$http_x_forwarded_for|$http_forwarded|$request_uri';
  }
}"""
            return start(name, conf.replace("NAME", name), "--network-alias",
                         f"trial-{role}.stage.svc.cluster.local")

        first = backend("api", "a")
        backend("courses", "reader")
        config = objects["ConfigMap", "trial-edge"]["data"]["nginx.conf"]
        edge = start("edge", config.replace("kube-dns.kube-system.svc.cluster.local", "127.0.0.11"),
                     "-v", f"{tls}:/etc/rugo/tls:ro", "-p", "127.0.0.1::8443")
        port = command("docker", "port", edge, "8443/tcp").split(":")[-1]

        def get(uri):
            return command("curl", "--silent", "--show-error", "--max-time", "4",
                           "--cacert", tls / "tls.crt", "-H", "Authorization: Bearer test",
                           "-H", "Cookie: sid=test", "-H", "X-Forwarded-For: 192.0.2.1",
                           "-H", "Forwarded: for=192.0.2.1", "-w", "|%{http_code}",
                           f"https://127.0.0.1:{port}{uri}")

        def wait_for(expected):
            until = time.monotonic() + 20
            while time.monotonic() < until:
                if get("/v1/progress").startswith(expected + "|"):
                    return
                time.sleep(.35)
            self.fail(command("docker", "logs", edge))

        wait_for("a")
        self.assertIn("a|Bearer test|sid=test|", get("/v1/profile"))
        public = get("/v1/courses/current?x=1")
        self.assertTrue(public.startswith("reader|||"), public)
        self.assertNotIn("192.0.2.1", public)
        self.assertTrue(public.endswith("||/v1/courses/current?x=1|200"), public)
        for uri in ("/metrics", "/internal/v1/authz/check", "/readyz"):
            self.assertTrue(get(uri).endswith("|404"))
        backend("api", "b")
        wait_for("b")
        wait_for("a")
        command("docker", "stop", "-t", "1", first)
        time.sleep(7)
        for _ in range(5):
            self.assertTrue(get("/v1/progress").startswith("b|"))
