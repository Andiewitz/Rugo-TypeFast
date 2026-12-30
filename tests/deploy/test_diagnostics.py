import io
import unittest
from contextlib import redirect_stdout

from diagnostics import annotate, summary


class Diagnostics(unittest.TestCase):
    def test_count_only_ready_addresses_for_each_service(self):
        def addresses(name, conditions):
            return {
                "kind": "EndpointSlice",
                "metadata": {"name": "sample", "labels": {"kubernetes.io/service-name": name}},
                "endpoints": [{"conditions": item} for item in conditions],
            }

        self.assertEqual(summary([
            addresses("trial-edge", [{"ready": True}, {"ready": False}, {}]),
            addresses("trial-edge", [{"ready": True}]),
            addresses("trial-api", []),
            addresses("kubernetes", [{"ready": True}]),
        ]), "trial-api endpoints 0 / trial-edge endpoints 2")

    def test_do_not_dump_credentials_or_messages_from_kubernetes(self):
        result = summary([
            {"kind": "Deployment", "metadata": {"name": "trial-api"},
             "spec": {"replicas": 2, "template": {"secret": "private"}}},
            {"kind": "HorizontalPodAutoscaler", "metadata": {"name": "trial-api"},
             "status": {"currentReplicas": 1, "desiredReplicas": 2}},
            {"kind": "Pod", "metadata": {"name": "trial-api-ab"},
             "status": {"containerStatuses": [{"ready": False, "state": {
                 "waiting": {"reason": "CrashLoopBackOff", "message": "private"}}}]}},
        ])
        self.assertIn("trial-api ready 0/2", result)
        self.assertIn("trial-api HPA 1 -> 2", result)
        self.assertIn("CrashLoopBackOff x1", result)
        self.assertNotIn("private", result)

    def test_annotation_is_one_line(self):
        output = io.StringIO()
        with redirect_stdout(output):
            annotate("notice", "99%\r\nready")
        self.assertEqual(output.getvalue(), "::notice::99%25%0D%0Aready\n")
