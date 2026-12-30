import csv
import io
import json
from pathlib import Path
import tempfile
import unittest

import budget


class BudgetTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.stage = self.root / "step-20"
        self.stage.mkdir()
        for n in (1, 2):
            lines = [f'rugo_user_learning_phase_seconds_sum{{operation="{op}",phase="hold",'
                     f'result="released"}} {n}' for op in budget.OPERATIONS]
            for phase in ("admission", "acquire"):
                lines.append(f'rugo_user_learning_phase_seconds_sum{{operation="league_page",'
                             f'phase="{phase}",result="ok"}} 150.0')
            (self.stage / f"metrics-{n}.txt").write_text("\n".join(lines) + "\n")

    def test_hotter_replica_and_canceled_leases(self):
        with (self.stage / "metrics-1.txt").open("a") as stream:
            stream.write('rugo_user_learning_phase_seconds_sum{operation="save",'
                         'phase="hold",result="canceled"} 2\n')
        row = budget.analyze(self.stage, 120, True)
        self.assertEqual(row["hold_a_s"], 8)
        self.assertEqual(row["hold_b_s"], 12)
        self.assertEqual(row["busier_bound"], 20)
        self.assertEqual(row["pooled_bound"], 24)
        self.assertEqual(row["total_ms"], 166.667)
        self.assertEqual(row["cpu_pct"], "")

    def test_extrapolation_requires_valid_counts(self):
        self.assertEqual(budget.analyze(self.stage, 100, False)["busier_bound"], "")
        with self.assertRaises(ValueError):
            budget.analyze(self.stage, 0, True)
        (self.stage / "metrics-2.txt").write_text("")
        with self.assertRaises(ValueError):
            budget.analyze(self.stage, 100, True)

    def test_changed_or_unknown_quota(self):
        self.assertIsNone(budget.cpu_snapshot(self.root))
        (self.root / "cpu.max").write_text("max 10000")
        self.assertIsNone(budget.cpu_snapshot(self.root))
        (self.root / "cpu.max").write_text("40000 10000")
        (self.root / "cpu.stat").write_text("usage_usec 95000\nnr_periods 10\nnr_throttled 2\n")
        start = budget.cpu_snapshot(self.root)
        self.assertEqual(start["cores"], 4)
        end = dict(start, clock=start["clock"]+1, cpu=2095000, periods=20, throttled=3)
        self.assertEqual(budget.cpu_usage(start, end)["cpu_pct"], 50)
        self.assertEqual(budget.cpu_usage(start, end)["throttled_period_pct"], 10)
        with self.assertRaises(ValueError):
            budget.cpu_usage(start, dict(end, cores=2))

    def test_cpu_projection_requires_a_passing_window(self):
        start = dict(cores=4, clock=1, cpu=0, periods=5, throttled=0)
        end = dict(cores=4, clock=41, cpu=120000000, periods=405, throttled=50)
        (self.stage / "cpu.json").write_text(json.dumps([start, end]))
        (self.stage / "result.json").write_text(json.dumps(dict(rate=30)))
        self.assertEqual(budget.analyze(self.stage, 1200, True)["cpu_projection"], 40)
        self.assertEqual(budget.analyze(self.stage, 1200, False)["cpu_projection"], "")

    def test_csv_matches_the_right_run(self):
        (self.root / "stages.csv").write_text(
            "rate,seconds,warmup,finished,result\n20,30,10,800,pass\n")
        result = self.stage / "result.json"
        result.write_text(json.dumps(dict(rate=20, duration=30, finished=800)))
        stream = io.StringIO()
        budget.report(self.root, stream)
        row, = csv.DictReader(io.StringIO(stream.getvalue()))
        self.assertEqual(row["stage"], "step-20")
        self.assertEqual(row["cycles"], "800")
        result.write_text(json.dumps(dict(rate=25, duration=30, finished=800)))
        with self.assertRaises(ValueError):
            budget.report(self.root, io.StringIO())
