from __future__ import annotations

import os
import sqlite3
import tempfile
import unittest

from evals.eval.synthetic.schema_builder import (
    SeededRandom,
    _create_rows_from_schema,
    _default_schema_spec,
    _validate_tables,
    build_synthetic_schema_and_sqlite,
)


class SeededRandomTests(unittest.TestCase):
    def test_next_is_deterministic_for_a_given_seed(self):
        rng1 = SeededRandom(42)
        rng2 = SeededRandom(42)
        sequence1 = [rng1.next() for _ in range(5)]
        sequence2 = [rng2.next() for _ in range(5)]
        self.assertEqual(sequence1, sequence2)

    def test_different_seeds_diverge(self):
        rng1 = SeededRandom(1)
        rng2 = SeededRandom(2)
        self.assertNotEqual(rng1.next(), rng2.next())

    def test_int_stays_within_bounds(self):
        rng = SeededRandom(99)
        for _ in range(200):
            value = rng.int(3, 8)
            self.assertGreaterEqual(value, 3)
            self.assertLessEqual(value, 8)

    def test_pick_returns_a_member_of_the_list(self):
        rng = SeededRandom(5)
        values = ["a", "b", "c"]
        for _ in range(20):
            self.assertIn(rng.pick(values), values)


class DefaultSchemaSpecTests(unittest.TestCase):
    def test_default_schema_has_three_related_tables(self):
        schema = _default_schema_spec("acme")
        table_names = [t["name"] for t in schema["tables"]]
        self.assertEqual(table_names, ["customers", "products", "orders"])
        orders = schema["tables"][2]
        fk_columns = [c for c in orders["columns"] if c.get("references")]
        self.assertEqual(len(fk_columns), 2)


class ValidateTablesTests(unittest.TestCase):
    def test_falls_back_when_no_tables_provided(self):
        result = _validate_tables("acme", {})
        self.assertEqual(result, _default_schema_spec("acme"))

    def test_normalizes_llm_payload_and_injects_missing_primary_key(self):
        payload = {
            "description": "A test schema",
            "tables": [
                {
                    "name": "Widgets",
                    "rowCount": 5,
                    "columns": [{"name": "Widget Name", "type": "string"}],
                }
            ],
        }
        result = _validate_tables("acme", payload)
        table = result["tables"][0]
        self.assertEqual(table["name"], "widgets")
        self.assertEqual(table["rowCount"], 12)  # clamped up to the minimum of 12
        column_names = [c["name"] for c in table["columns"]]
        self.assertIn("widgets_id", column_names)
        self.assertTrue(any(c.get("primaryKey") for c in table["columns"]))


class CreateRowsFromSchemaTests(unittest.TestCase):
    def test_is_deterministic_for_a_given_seed(self):
        schema = _default_schema_spec("acme")
        rows1 = _create_rows_from_schema(schema=schema, seed=42)
        rows2 = _create_rows_from_schema(schema=schema, seed=42)
        self.assertEqual(rows1, rows2)

    def test_row_counts_match_schema_and_foreign_keys_reference_real_rows(self):
        schema = _default_schema_spec("acme")
        rows = _create_rows_from_schema(schema=schema, seed=1)
        self.assertEqual(len(rows["customers"]), 48)
        self.assertEqual(len(rows["orders"]), 420)
        customer_ids = {r["customer_id"] for r in rows["customers"]}
        for order in rows["orders"]:
            self.assertIn(order["customer_id"], customer_ids)


class BuildSyntheticSchemaAndSqliteTests(unittest.TestCase):
    def test_writes_a_queryable_sqlite_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            sqlite_path = os.path.join(tmp, "acme.sqlite")
            schema = build_synthetic_schema_and_sqlite(
                options={"domain": "acme", "seed": 42}, sqlite_path=sqlite_path
            )
            self.assertTrue(os.path.exists(sqlite_path))

            conn = sqlite3.connect(sqlite_path)
            try:
                count = conn.execute("SELECT COUNT(*) FROM customers").fetchone()[0]
                self.assertEqual(count, 48)
                joined = conn.execute(
                    "SELECT COUNT(*) FROM orders o JOIN customers c ON o.customer_id = c.customer_id"
                ).fetchone()[0]
                self.assertEqual(joined, 420)
            finally:
                conn.close()

            self.assertEqual(schema["domain"], "acme")


if __name__ == "__main__":
    unittest.main()
