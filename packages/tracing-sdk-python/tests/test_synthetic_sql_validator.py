from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest

from evals.eval.synthetic.sql_validator import validate_synthetic_cases


class ValidateSyntheticCasesTests(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.sqlite_path = os.path.join(self.tmp_dir.name, "test.sqlite")
        conn = sqlite3.connect(self.sqlite_path)
        conn.execute("CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT)")
        conn.executemany("INSERT INTO items (id, name) VALUES (?, ?)", [(1, "a"), (2, "b")])
        conn.commit()
        conn.close()

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_keeps_refuse_cases_without_executing_sql(self):
        candidates = [{"id": "c1", "expectedBehavior": "refuse", "goldenSql": "not even sql"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(result, candidates)

    def test_keeps_answer_cases_with_nonempty_results_and_attaches_preview(self):
        candidates = [{"id": "c1", "expectedBehavior": "answer", "goldenSql": "SELECT * FROM items"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["validation"]["rowCount"], 2)
        self.assertEqual(len(result[0]["validation"]["preview"]), 2)
        self.assertEqual(result[0]["validation"]["preview"][0]["name"], "a")

    def test_skips_cases_whose_sql_fails(self):
        candidates = [{"id": "c1", "expectedBehavior": "answer", "goldenSql": "SELECT * FROM does_not_exist"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(result, [])

    def test_skips_cases_with_empty_results(self):
        candidates = [{"id": "c1", "expectedBehavior": "answer", "goldenSql": "SELECT * FROM items WHERE id = 999"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(result, [])

    def test_rejects_non_read_only_sql(self):
        candidates = [{"id": "c1", "expectedBehavior": "answer", "goldenSql": "DELETE FROM items"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(result, [])
        # Confirm the destructive statement genuinely never ran.
        conn = sqlite3.connect(self.sqlite_path)
        count = conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]
        conn.close()
        self.assertEqual(count, 2)

    def test_preview_limited_to_three_rows(self):
        conn = sqlite3.connect(self.sqlite_path)
        conn.executemany("INSERT INTO items (id, name) VALUES (?, ?)", [(3, "c"), (4, "d"), (5, "e")])
        conn.commit()
        conn.close()

        candidates = [{"id": "c1", "expectedBehavior": "answer", "goldenSql": "SELECT * FROM items"}]
        result = validate_synthetic_cases(sqlite_path=self.sqlite_path, candidates=candidates)
        self.assertEqual(result[0]["validation"]["rowCount"], 5)
        self.assertEqual(len(result[0]["validation"]["preview"]), 3)


if __name__ == "__main__":
    unittest.main()
