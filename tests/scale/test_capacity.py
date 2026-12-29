"""Run with python3 -B -m unittest discover -s tests/scale."""
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

import capacity


class CapacityTests(unittest.TestCase):
    def test_generator_failure_is_not_a_capacity_limit(self):
        with tempfile.TemporaryDirectory() as name:
            folder = Path(name)
            data = dict(learners=50, seconds=180, requests=1500, errors=0,
                        correct=1, ms={"p(95)": 500, "p(99)": 600})
            result = folder / "result.json"
            result.write_text(json.dumps(data))
            log = folder / "k6.log"
            log.write_text('level=error msg="thresholds on metrics \'gameplay_ms\' have been crossed"')
            self.assertFalse(capacity.passed(folder, 50, 180))
            data["ms"]["p(95)"] = 499
            result.write_text(json.dumps(data))
            log.write_text("")
            self.assertTrue(capacity.passed(folder, 50, 180))
            with self.assertRaises(RuntimeError):
                capacity.passed(folder, 50, 900)
            log.write_text('level=error msg="unexpected exception"')
            with self.assertRaises(RuntimeError):
                capacity.passed(folder, 50, 180)

    def test_search_bounds_the_first_failure(self):
        with patch.object(capacity, "stage", lambda root, n, users: users <= 740):
            passing = capacity.search(None, 2, 2000)
            self.assertGreaterEqual(max(passing)[0], 740 / 1.1)
            self.assertLessEqual(max(passing)[0], 740)
            self.assertEqual(max(capacity.search(None, 2, 89)), (89, 2))

    def test_confirm_lower_candidate_after_failed_soak(self):
        attempts = []

        def sample(root, replicas, users, seconds=180):
            if seconds == 900:
                attempts.append((users, replicas))
                return users <= 10
            return users <= (25 if replicas == 2 else 10)

        with patch.object(capacity, "stage", sample):
            capacity.campaign(None, 25)
        self.assertEqual(attempts, [(25, 2), (10, 4)])

    def test_focused_search_never_assumes_start_is_a_pass(self):
        tried = []

        def sample(root, replicas, users):
            tried.append(users)
            return users <= 1010

        with patch.object(capacity, "stage", sample):
            results = capacity.search(None, 4, 2500, start=1500)
        self.assertEqual(tried[0], 1500)
        self.assertLessEqual(max(results)[0], 1010)
        self.assertGreaterEqual(max(results)[0], 1010 / 1.1)
        with self.assertRaises(ValueError):
            capacity.campaign(None, 100, start=101)
