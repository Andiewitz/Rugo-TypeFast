import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import paired


class PairedTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.folder = Path(root.name)
        self.result = dict(learners=10, seconds=90, requests=150, errors=0,
                           correct=1, ms={"p(95)": 90, "p(99)": 250})
        self.write_result()
        (self.folder / "k6.log").write_text("")
        self.pairs = self.folder / "pairs.csv"
        self.header = "elapsed_s,a_status,a_ms,b_status,b_ms\n"
        self.pairs.write_text(self.header + "30,200,7,200,9\n")

    def write_result(self):
        (self.folder / "result.json").write_text(json.dumps(self.result))

    def test_gameplay_and_availability_are_independent(self):
        self.pairs.write_text(self.header + "30,503,2000,200,10\n33,0,3000,503,2000\n")
        report = paired.summarize(self.folder, 10, "board")
        self.assertEqual(report["both_unavailable"], 1)
        self.assertEqual(report["transport_errors"], 1)
        self.assertEqual(report["pairs"], 2)
        self.assertTrue(report["gameplay_passed"])

    def test_mismatched_views_cannot_be_compared(self):
        with self.assertRaises(ValueError):
            paired.summarize(self.folder, 10, "standing")
        self.result.update(leagueView="standing", errors=.02)
        self.write_result()
        self.assertFalse(paired.summarize(self.folder, 10, "standing")["gameplay_passed"])

    def test_missing_samples_are_not_successful(self):
        self.pairs.write_text(self.header)
        with self.assertRaises(ValueError):
            paired.summarize(self.folder, 10, "board")

    def test_probe_does_not_follow_redirects(self):
        with patch.object(paired.http.client, "HTTPConnection") as connection:
            client = connection.return_value
            client.getresponse.return_value.status = 302
            status, _ = paired.ping(15801)
            self.assertEqual(status, 302)
            connection.assert_called_once_with("127.0.0.1", 15801, timeout=3)
            client.request.assert_called_once_with("GET", "/readyz")
            client.close.assert_called_once()

    def test_timeout_counts_as_transport_failure(self):
        with patch.object(paired.http.client, "HTTPConnection") as connection:
            client = connection.return_value
            client.getresponse.side_effect = TimeoutError
            status, _ = paired.ping(15802)
            self.assertEqual(status, 0)
            client.close.assert_called_once()
