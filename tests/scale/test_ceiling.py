import json
from pathlib import Path
import tempfile
import unittest

import ceiling


class CeilingTests(unittest.TestCase):
    def setUp(self):
        root = tempfile.TemporaryDirectory()
        self.addCleanup(root.cleanup)
        self.folder = Path(root.name)
        delay = {"p(95)": 45, "p(99)": 150}
        self.data = dict(rate=10, duration=30, warmup=10, accounts=300, offered=400,
                         dropped=0, started=400, finished=400, errors=0, valid=1,
                         ms=delay, cycle=delay,
                         byRoute={name: dict(delay, invalid=0) for name in ceiling.ROUTES})
        self.ledger = dict(Expected=400, Matched=400, Missing=0, Unexpected=0, Inconsistent=0)
        self.pairs = self.folder / "pairs.csv"
        self.pairs.write_text("a_status,b_status\n" + "200,200\n" * 10)
        self.log = self.folder / "k6.log"
        self.log.write_text("")

    def result(self, code=0):
        (self.folder / "result.json").write_text(json.dumps(self.data))
        (self.folder / "ledger.json").write_text(json.dumps(self.ledger))
        return ceiling.summarize(self.folder, 10, 10, 30, code)["result"]

    def test_valid_run_and_exit_status(self):
        self.assertEqual(self.result(), "pass")
        self.assertEqual(self.result(99), "threshold")
        with self.assertRaises(RuntimeError):
            self.result(1)

    def test_generator_fault_is_not_a_capacity_measurement(self):
        self.log.write_text('level=error msg="script failed"')
        with self.assertRaises(RuntimeError):
            self.result(99)

    def test_preserves_worker_budget(self):
        self.data.update(workers=384)
        self.assertEqual(self.result(), "pass")
        report = ceiling.summarize(self.folder, 10, 10, 30, 0)
        self.assertEqual(report["workers"], 384)

    def test_invalid_data(self):
        self.data["offered"] = 399
        with self.assertRaises(ValueError):
            self.result()
        self.data["offered"] = 400
        self.pairs.write_text("a_status,b_status\n200,200\n")
        with self.assertRaises(ValueError):
            self.result()

    def test_rejects_missed_arrivals_and_bad_projections(self):
        self.data.update(dropped=1, started=399, finished=399)
        self.ledger.update(Inconsistent=1)
        self.assertEqual(self.result(), "arrivals+ledger")

    def test_readiness_and_route_thresholds_even_with_healthy_aggregate(self):
        self.pairs.write_text("a_status,b_status\n" + "200,200\n" * 9 + "200,503\n")
        self.data["byRoute"]["save"]["p(95)"] = 500
        self.data["byRoute"]["standing"]["invalid"] = .01
        self.assertEqual(self.result(), "readiness+save+standing")

    def test_narrows_then_tries_lower_pass_after_failed_confirmation(self):
        calls = []

        def stage(rate, long):
            calls.append((rate, long))
            return rate <= (45 if long else 46)

        self.assertEqual(ceiling.search(stage, [40, 50, 60], 1), 45)
        self.assertEqual(calls[-2:], [(46, True), (45, True)])
        self.assertNotIn((60, False), calls)

    def test_finds_lowest_rate_or_reports_failure(self):
        self.assertEqual(ceiling.search(lambda rate, long: rate == 1, [20], 2), 1)
        self.assertEqual(ceiling.search(lambda rate, long: False, [20], 2), 0)
        self.assertEqual(ceiling.search(lambda rate, long: True, [20, 30], 2), 30)
