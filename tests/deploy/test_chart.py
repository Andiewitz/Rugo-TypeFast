"""Render real Helm releases without contacting a cluster."""
from pathlib import Path
import subprocess
import unittest

import yaml

CHART = Path(__file__).resolve().parents[2] / "deploy/rugo"


def render(*overrides, split=False, ha=False, invalid=False):
    args = ["helm", "template", "trial", str(CHART), "--namespace", "stage"]
    if split:
        args.extend(["-f", str(CHART / "split.yaml")])
    if ha:
        args.extend(["-f", str(CHART / "high-availability.yaml")])
    for entry in ("image=registry.example/rugo:test", "appOrigin=https://rugo.example",
                  "proxyCIDR=10.10.0.0/20", *overrides):
        args.extend(["--set", entry])
    proc = subprocess.run(args, capture_output=True, text=True)
    if invalid:
        if not proc.returncode:
            raise AssertionError(f"accepted invalid values {overrides}")
        return proc.stderr
    if proc.returncode:
        raise AssertionError(proc.stderr)
    docs = [doc for doc in yaml.safe_load_all(proc.stdout) if doc]
    objects = {(d["kind"], d["metadata"]["name"]): d for d in docs}
    if len(objects) != len(docs):
        raise AssertionError("duplicate resource")
    return objects


def container(objects, name):
    return objects["Deployment", name]["spec"]["template"]["spec"]["containers"][0]


def env(objects, name):
    return {entry["name"]: entry.get("value", entry.get("valueFrom"))
            for entry in container(objects, name)["env"]}


class Services(unittest.TestCase):
    def test_default_role_and_independent_scaling(self):
        mono = render()
        self.assertEqual(env(mono, "trial-api")["APP_ROLE"], "monolith")
        self.assertNotIn(("Deployment", "trial-courses"), mono)
        split = render("courses.maxReplicas=3", split=True)
        self.assertEqual(env(split, "trial-api")["APP_ROLE"], "core")
        for name, maximum in (("trial-api", 2), ("trial-courses", 3)):
            spec = split["Deployment", name]["spec"]
            self.assertNotIn("replicas", spec)
            hpa = split["HorizontalPodAutoscaler", name]["spec"]
            self.assertEqual(hpa["scaleTargetRef"]["name"], name)
            self.assertEqual((hpa["minReplicas"], hpa["maxReplicas"]), (1, maximum))
            self.assertEqual(env(split, name)["REPLICA_COUNT"], str(maximum * 2 + 1))
            self.assertGreaterEqual(hpa["behavior"]["scaleDown"]["stabilizationWindowSeconds"], 300)
            self.assertEqual(split["Service", name]["spec"]["selector"],
                             spec["template"]["metadata"]["labels"])
            self.assertEqual(container(split, name)["readinessProbe"]["httpGet"]["path"], "/readyz")

    def test_public_reader_cannot_inherit_core_secrets(self):
        split = render(split=True)
        reader = env(split, "trial-courses")
        self.assertNotIn("envFrom", container(split, "trial-courses"))
        self.assertEqual(reader["APP_ROLE"], "courses")
        self.assertNotIn("DATABASE_URL", reader)
        self.assertEqual(reader["LEARNING_DATABASE_URL"]["secretKeyRef"]["name"], "rugo-courses")
        self.assertEqual(reader["REDIS_URL"], env(split, "trial-api")["REDIS_URL"])
        self.assertIn("reader secret", render("courses.secret=rugo-core", split=True, invalid=True))

    def test_peak_budget_and_config_validation(self):
        for value in ["mode=typo", "api.maxReplicas=0", "courses.cpuRequest=0m",
                      "api.maxReplicas=1.2", "appOrigin=http://example.com",
                      "proxyCIDR=0.0.0.0/0", "api.learningConnections=0"]:
            with self.subTest(value=value):
                render(value, invalid=True)
        for value in ["budgets.postgres=9", "budgets.learning=9", "courses.maxReplicas=4"]:
            self.assertIn("SQL connection budget exceeded", render(value, split=True, invalid=True))

    def test_fixed_replica_mode(self):
        objects = render("api.maxReplicas=1")
        self.assertNotIn(("HorizontalPodAutoscaler", "trial-api"), objects)
        self.assertEqual(objects["Deployment", "trial-api"]["spec"]["replicas"], 1)
