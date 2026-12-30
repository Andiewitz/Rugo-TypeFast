"""Check the capacity floor, SQL reservations and failure domains together."""
import unittest

from test_chart import container, env, render


BUDGETS = ("budgets.postgres=14", "budgets.learning=14")


class Availability(unittest.TestCase):
    def test_small_install_preserves_one_pod_and_soft_placement(self):
        objects = render(split=True)
        for name in ("trial-api", "trial-courses", "trial-edge"):
            self.assertNotIn(("PodDisruptionBudget", name), objects)
            self.assertEqual(objects["HorizontalPodAutoscaler", name]["spec"]["minReplicas"], 1)
            spec = objects["Deployment", name]["spec"]["template"]["spec"]
            spread, = spec["topologySpreadConstraints"]
            self.assertEqual(spread["whenUnsatisfiable"], "ScheduleAnyway")
            self.assertNotIn("minDomains", spread)

    def test_protected_roles_have_distinct_selectors_and_scale_independently(self):
        for split in (False, True):
            objects = render(*BUDGETS, split=split, ha=True)
            names = {"trial-api", "trial-edge"}
            if split:
                names.add("trial-courses")
            for kind in ("PodDisruptionBudget", "HorizontalPodAutoscaler", "Deployment"):
                self.assertEqual({name for k, name in objects if k == kind}, names)
            for name in names:
                with self.subTest(name=name, split=split):
                    spec = objects["Deployment", name]["spec"]
                    labels = spec["template"]["metadata"]["labels"]
                    self.assertEqual(labels, {
                        "app.kubernetes.io/instance": "trial",
                        "app.kubernetes.io/component": name.removeprefix("trial-"),
                    })
                    hpa = objects["HorizontalPodAutoscaler", name]["spec"]
                    self.assertEqual((hpa["minReplicas"], hpa["maxReplicas"]), (2, 3))
                    self.assertNotIn("replicas", spec)
                    self.assertEqual(spec["strategy"]["rollingUpdate"]["maxUnavailable"], 0)
                    pdb = objects["PodDisruptionBudget", name]["spec"]
                    self.assertEqual(pdb["selector"]["matchLabels"], labels)
                    self.assertEqual(pdb["maxUnavailable"], 1)
                    self.assertEqual(pdb["unhealthyPodEvictionPolicy"], "AlwaysAllow")
                    spread, = spec["template"]["spec"]["topologySpreadConstraints"]
                    self.assertEqual(spread["labelSelector"]["matchLabels"], labels)
                    self.assertEqual(spread["matchLabelKeys"], ["pod-template-hash"])
                    self.assertEqual(spread["topologyKey"], "kubernetes.io/hostname")
                    self.assertEqual(spread["nodeTaintsPolicy"], "Honor")
                    self.assertEqual(spread["whenUnsatisfiable"], "DoNotSchedule")
                    self.assertEqual((spread["minDomains"], spread["maxSkew"]), (2, 1))
                    readiness = container(objects, name)["readinessProbe"]
                    self.assertEqual((readiness["failureThreshold"], readiness["periodSeconds"]), (2, 3))
                    if name != "trial-edge":
                        self.assertEqual(env(objects, name)["REPLICA_COUNT"], "7")

    def test_fixed_pair_does_not_need_metrics(self):
        objects = render("api.minReplicas=2", "edge.minReplicas=2")
        for name in ("trial-api", "trial-edge"):
            self.assertNotIn(("HorizontalPodAutoscaler", name), objects)
            self.assertEqual(objects["Deployment", name]["spec"]["replicas"], 2)
            self.assertIn(("PodDisruptionBudget", name), objects)

    def test_invalid_floors_never_silently_reduce_availability(self):
        for role in ("api", "courses", "edge"):
            for value in ("0", "-1", "1.5", "3"):
                with self.subTest(role=role, value=value):
                    render(f"{role}.minReplicas={value}", split=True, invalid=True)

    def test_adding_a_floor_never_silently_expands_the_database_budget(self):
        for split in (False, True):
            for small in ("budgets.postgres=13", "budgets.learning=13"):
                error = render(*BUDGETS, small, split=split, ha=True, invalid=True)
                self.assertIn("Need PostgreSQL 14 and learning 14", error)


class FailureDrill(unittest.TestCase):
    def test_broken_connection_during_handoff_is_reported(self):
        from pod_failover import check_samples

        self.assertEqual(check_samples([200] * 40, 200, "courses"), 0)
        codes = [401] * 12 + [0, 502] + [401] * 26
        self.assertEqual(check_samples(codes, 401, "api"), 2)

    def test_short_run_bad_baseline_auth_bypass_or_late_errors_fail(self):
        from pod_failover import check_samples

        for codes in ([401] * 39, [0] + [401] * 39,
                      [401] * 14 + [200] + [401] * 25, [401] * 39 + [503],
                      [401] * 14 + [504] * 4 + [401] * 22):
            with self.subTest(codes=codes):
                with self.assertRaises(RuntimeError):
                    check_samples(codes, 401, "api")

    def test_only_the_last_peer_gets_credit_for_a_success(self):
        from unittest.mock import patch
        from pod_failover import routed_to

        line = "10.2.0.1 GET /v1/progress 401 0.01 10.2.0.2:3001, 10.2.0.3:3001 upstream=503, 401"
        with patch("pod_failover.kubectl", return_value=line):
            for ip, served in (("10.2.0.2", False), ("10.2.0.3", True)):
                pod = {"status": {"podIP": ip}}
                self.assertEqual(routed_to("api", pod, "/v1/progress", 401, "now"), served)
                self.assertFalse(routed_to("api", pod, "/v1/profile", 401, "now"))
