import csv
import io
import json
from pathlib import Path
import tempfile
import unittest

import report


class ReportTests(unittest.TestCase):
    def test_replicas_sum_only_server_counters(self):
        with tempfile.TemporaryDirectory() as name:
            root = Path(name)
            folder = root / "run-2-25"
            folder.mkdir()
            data = dict(learners=25, seconds=180, requests=540, errors=0.01,
                        correct=1, ms={"p(95)": 97, "p(99)": 550})
            (folder / "result.json").write_text(json.dumps(data))
            (folder / "k6.log").write_text("")
            for i in (1, 2):
                lines = [f"rugo_user_{key} {i}" for field, key in report.counters.items()
                         if field != "league_joins"]
                (folder / f"metrics-{i}.txt").write_text("\n".join(lines))
            output = io.StringIO()
            report.report(root, output)
            row, = csv.DictReader(io.StringIO(output.getvalue()))
            self.assertEqual(row["passed"], "False")
            self.assertEqual(float(row["rps"]), 3)
            self.assertEqual(float(row["learning_wait_s"]), 3)
            self.assertEqual(float(row["league_pages"]), 3)
            self.assertEqual(float(row["league_joins"]), 0)
            self.assertEqual(float(row["error_pct"]), 1)
            (folder / "metrics-1.txt").write_text("")
            with self.assertRaises(ValueError):
                report.report(root, io.StringIO())

    def test_no_samples_is_an_error(self):
        with tempfile.TemporaryDirectory() as name:
            with self.assertRaises(ValueError):
                report.report(Path(name), io.StringIO())
