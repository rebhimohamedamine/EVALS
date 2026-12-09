from __future__ import annotations

import json
import os
import sqlite3
import tempfile
import unittest

from evals.eval.synthetic.pipeline import generate_synthetic_dataset


class GenerateSyntheticDatasetTests(unittest.TestCase):
    def test_from_scratch_end_to_end_writes_files_and_validates_against_sqlite(self):
        with tempfile.TemporaryDirectory() as tmp:
            result = generate_synthetic_dataset({
                "domain": "Test Ecommerce!",
                "outputRoot": tmp,
                "method": "from_scratch",
                "seed": 42,
            })

            self.assertTrue(os.path.exists(result["datasetPath"]))
            self.assertTrue(os.path.exists(result["sqlitePath"]))
            self.assertTrue(os.path.exists(result["casesPath"]))

            dataset = result["dataset"]
            self.assertEqual(dataset["domain"], "test_ecommerce")
            self.assertEqual(dataset["version"], "synthetic-v2")
            self.assertEqual(len(dataset["cases"]), 13)

            for case_item in dataset["cases"]:
                self.assertTrue(case_item["goldenInsight"])
                if case_item["expectedBehavior"] == "answer":
                    self.assertIn("validation", case_item)
                    self.assertGreater(case_item["validation"]["rowCount"], 0)

            with open(result["datasetPath"], encoding="utf-8") as f:
                on_disk = json.load(f)
            self.assertEqual(on_disk["domain"], "test_ecommerce")

            with open(result["casesPath"], encoding="utf-8") as f:
                cases_on_disk = json.load(f)
            self.assertEqual(len(cases_on_disk), 13)

    def test_is_deterministic_for_the_same_seed(self):
        with tempfile.TemporaryDirectory() as tmp:
            result1 = generate_synthetic_dataset({"domain": "det_test_a", "outputRoot": tmp, "seed": 7})
            result2 = generate_synthetic_dataset({"domain": "det_test_b", "outputRoot": tmp, "seed": 7})

            sql_by_id_1 = {c["id"].replace("det_test_a", "x"): c["goldenSql"] for c in result1["dataset"]["cases"]}
            sql_by_id_2 = {c["id"].replace("det_test_b", "x"): c["goldenSql"] for c in result2["dataset"]["cases"]}
            self.assertEqual(sql_by_id_1, sql_by_id_2)

    def test_custom_schema_file_is_used_instead_of_generation(self):
        with tempfile.TemporaryDirectory() as tmp:
            schema_path = os.path.join(tmp, "schema.json")
            custom_schema = {
                "domain": "custom",
                "description": "custom schema",
                "tables": [
                    {
                        "name": "events",
                        "rowCount": 20,
                        "columns": [
                            {"name": "event_id", "type": "integer", "primaryKey": True},
                            {"name": "event_type", "type": "text"},
                        ],
                    }
                ],
            }
            with open(schema_path, "w", encoding="utf-8") as f:
                json.dump(custom_schema, f)

            result = generate_synthetic_dataset({
                "domain": "schema_test", "outputRoot": tmp, "schemaPath": schema_path, "seed": 1,
            })

            self.assertEqual([t["name"] for t in result["dataset"]["schema"]["tables"]], ["events"])
            conn = sqlite3.connect(result["sqlitePath"])
            count = conn.execute("SELECT COUNT(*) FROM events").fetchone()[0]
            conn.close()
            self.assertEqual(count, 20)

    def test_from_tools_tops_up_missing_difficulty_buckets_via_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            caps_path = os.path.join(tmp, "caps.json")
            with open(caps_path, "w", encoding="utf-8") as f:
                json.dump({"sql_capabilities": [{"patternName": "join query", "complexity": 3}]}, f)

            result = generate_synthetic_dataset({
                "domain": "topup_test", "outputRoot": tmp, "method": "from_tools",
                "capabilitiesPath": caps_path, "seed": 2,
            })

            counts = {}
            for c in result["dataset"]["cases"]:
                counts[c["difficulty"]] = counts.get(c["difficulty"], 0) + 1
            self.assertGreaterEqual(counts.get("easy", 0), 3)
            self.assertGreaterEqual(counts.get("adversarial", 0), 2)

    def test_dedupes_identical_input_and_sql_pairs(self):
        with tempfile.TemporaryDirectory() as tmp:
            goldens_path = os.path.join(tmp, "goldens.json")
            # Two identical goldens should collapse to the same generated
            # variants rather than doubling the candidate pool.
            with open(goldens_path, "w", encoding="utf-8") as f:
                json.dump({"goldens": [
                    {"id": "g1", "input": "How many customers are there?", "goldenSql": "SELECT COUNT(*) FROM customers"},
                    {"id": "g2", "input": "How many customers are there?", "goldenSql": "SELECT COUNT(*) FROM customers"},
                ]}, f)

            result = generate_synthetic_dataset({
                "domain": "dedupe_test", "outputRoot": tmp, "method": "from_goldens",
                "goldensPath": goldens_path, "seed": 4,
            })
            inputs_and_sql = [(c["input"], c["goldenSql"]) for c in result["dataset"]["cases"] if c["source"]["method"] == "from_goldens"]
            self.assertEqual(len(inputs_and_sql), len(set(inputs_and_sql)))


if __name__ == "__main__":
    unittest.main()
