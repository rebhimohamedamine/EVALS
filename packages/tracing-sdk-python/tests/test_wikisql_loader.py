from __future__ import annotations

import json
import os
import tempfile
import unittest

from evals.eval.benchmarks.wikisql.wikisql_loader import (
    load_wiki_sql_benchmark_from_disk,
    load_wiki_sql_dataset_rows,
    load_wiki_sql_examples,
    wiki_sql_example_to_dataset_row,
)


class WikiSqlLoaderTests(unittest.TestCase):
    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.data_dir = self.tmp_dir.name

        table = {
            "id": "1-1000181-1",
            "header": ["Player", "Team", "Points"],
            "types": ["text", "text", "real"],
            "name": "Season Stats",
        }
        with open(os.path.join(self.data_dir, "dev.tables.jsonl"), "w", encoding="utf-8") as f:
            f.write(json.dumps(table) + "\n")

        examples = [
            {
                "phase": 1,
                "question": "How many points did the player score?",
                "table_id": "1-1000181-1",
                "sql": {"sel": 2, "agg": 0, "conds": [[0, 0, "John Doe"]]},
            },
            {
                "phase": 1,
                "question": "What is the max points?",
                "table_id": "1-1000181-1",
                "sql": {"sel": 2, "agg": 1, "conds": []},
            },
        ]
        with open(os.path.join(self.data_dir, "dev.jsonl"), "w", encoding="utf-8") as f:
            for example in examples:
                f.write(json.dumps(example) + "\n")

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_load_examples_reconstructs_sql_with_condition(self):
        examples = load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev"})
        self.assertEqual(len(examples), 2)
        first = examples[0]
        self.assertEqual(first["goldenSql"], """SELECT "Points" FROM "1-1000181-1" WHERE "Player" = 'John Doe'""")
        self.assertEqual(first["selectColumn"], "Points")
        self.assertEqual(first["aggregator"], "none")

    def test_load_examples_reconstructs_aggregate_sql(self):
        examples = load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev"})
        second = examples[1]
        self.assertEqual(second["goldenSql"], 'SELECT MAX("Points") FROM "1-1000181-1"')
        self.assertEqual(second["aggregator"], "max")
        self.assertEqual(second["conditions"], [])

    def test_load_examples_filters_by_table_id_raises_when_nothing_matches(self):
        with self.assertRaises(RuntimeError):
            load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev", "tableIds": ["missing-table"]})

    def test_load_examples_respects_limit(self):
        examples = load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev", "limit": 1})
        self.assertEqual(len(examples), 1)

    def test_example_to_dataset_row_includes_table_context_by_default(self):
        examples = load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev"})
        row = wiki_sql_example_to_dataset_row(examples[0])
        self.assertIn("Table: Season Stats", row["context"])
        self.assertIn("Columns: Player, Team, Points", row["context"])
        self.assertEqual(row["groundTruth"], examples[0]["goldenSql"])

    def test_example_to_dataset_row_can_omit_table_context(self):
        examples = load_wiki_sql_examples({"dataDir": self.data_dir, "split": "dev"})
        row = wiki_sql_example_to_dataset_row(examples[0], {"includeTableContext": False})
        self.assertNotIn("context", row)

    def test_load_dataset_rows_end_to_end(self):
        rows = load_wiki_sql_dataset_rows({"dataDir": self.data_dir, "split": "dev"})
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[0]["input"], "How many points did the player score?")

    def test_load_benchmark_from_disk_bundles_metadata(self):
        loaded = load_wiki_sql_benchmark_from_disk({"dataDir": self.data_dir, "split": "dev"})
        self.assertEqual(loaded["benchmarkId"], "wikisql")
        self.assertEqual(loaded["split"], "dev")
        self.assertEqual(len(loaded["examples"]), 2)
        self.assertEqual(len(loaded["rows"]), 2)
        self.assertEqual(loaded["sourceMetadata"]["rowCount"], 2)

    def test_missing_file_raises_helpful_error(self):
        with tempfile.TemporaryDirectory() as empty_dir:
            with self.assertRaises(RuntimeError) as ctx:
                load_wiki_sql_examples({"dataDir": empty_dir, "split": "dev"})
            self.assertIn("Download WikiSQL", str(ctx.exception))

    def test_no_matching_examples_raises(self):
        with self.assertRaises(RuntimeError):
            load_wiki_sql_examples({"dataDir": self.data_dir, "split": "test"})


if __name__ == "__main__":
    unittest.main()
