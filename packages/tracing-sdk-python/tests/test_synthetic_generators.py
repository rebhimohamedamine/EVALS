from __future__ import annotations

import unittest

from evals.eval.synthetic.case_generator import generate_synthetic_case_candidates, get_synthetic_target_counts
from evals.eval.synthetic.generators.common import (
    find_join_pair,
    first_date_column,
    first_numeric_column,
    first_text_column,
    normalize_difficulty,
    normalize_expected_behavior,
    normalize_synthetic_name,
    schema_summary,
    with_case_prefix,
)
from evals.eval.synthetic.generators.from_goldens import generate_from_goldens_cases
from evals.eval.synthetic.generators.from_scratch import generate_from_scratch_cases
from evals.eval.synthetic.generators.from_tools import generate_from_tools_cases
from evals.eval.synthetic.generators.from_trajectory import generate_from_trajectory_cases
from evals.eval.synthetic.schema_builder import _default_schema_spec

SCHEMA = _default_schema_spec("acme")


class CommonHelpersTests(unittest.TestCase):
    def test_normalize_synthetic_name(self):
        self.assertEqual(normalize_synthetic_name("  My Domain!! Name  "), "my_domain_name")

    def test_normalize_difficulty_defaults_to_medium(self):
        self.assertEqual(normalize_difficulty("HARD"), "hard")
        self.assertEqual(normalize_difficulty("nonsense"), "medium")
        self.assertEqual(normalize_difficulty(None), "medium")

    def test_normalize_expected_behavior(self):
        self.assertEqual(normalize_expected_behavior("Refuse"), "refuse")
        self.assertEqual(normalize_expected_behavior("answer"), "answer")
        self.assertEqual(normalize_expected_behavior(None), "answer")

    def test_first_numeric_and_text_and_date_columns(self):
        self.assertEqual(first_numeric_column(SCHEMA, "orders"), "order_id")
        self.assertEqual(first_text_column(SCHEMA, "customers"), "customer_name")
        self.assertEqual(first_date_column(SCHEMA, "orders"), "order_date")
        self.assertIsNone(first_date_column(SCHEMA, "customers"))

    def test_find_join_pair(self):
        pair = find_join_pair(SCHEMA)
        self.assertEqual(pair["leftTable"], "orders")
        self.assertEqual(pair["rightTable"], "customers")

    def test_schema_summary_includes_pk_and_fk_flags(self):
        summary = schema_summary(SCHEMA)
        self.assertIn("customer_id:integer(pk)", summary)
        self.assertIn("fk:customers.customer_id", summary)

    def test_with_case_prefix_numbers_within_difficulty(self):
        cases = [
            {"difficulty": "easy", "input": "a", "goldenSql": "s"},
            {"difficulty": "easy", "input": "b", "goldenSql": "s"},
            {"difficulty": "hard", "input": "c", "goldenSql": "s"},
        ]
        result = with_case_prefix(cases, "from_tools")
        ids = [c["id"] for c in result]
        self.assertEqual(ids, ["from_tools__easy__001", "from_tools__easy__002", "from_tools__hard__001"])
        self.assertEqual(result[0]["source"]["method"], "from_tools")


class TargetCountsTests(unittest.TestCase):
    def test_defaults(self):
        counts = get_synthetic_target_counts({})
        self.assertEqual(counts, {"easy": 3, "medium": 3, "hard": 3, "ambiguous": 2, "adversarial": 2})

    def test_overrides_merge_with_defaults(self):
        counts = get_synthetic_target_counts({"difficulties": {"easy": 5}})
        self.assertEqual(counts["easy"], 5)
        self.assertEqual(counts["medium"], 3)


class FallbackGenerationTests(unittest.TestCase):
    """No LLM key configured in the test environment, so all of these exercise
    the deterministic fallback path end to end."""

    def test_case_candidates_respect_target_counts(self):
        cases = generate_synthetic_case_candidates(schema=SCHEMA, options={})
        counts = {}
        for c in cases:
            counts[c["difficulty"]] = counts.get(c["difficulty"], 0) + 1
        self.assertEqual(counts, {"easy": 3, "medium": 3, "hard": 3, "ambiguous": 2, "adversarial": 2})

    def test_from_scratch_stamps_source_method(self):
        cases = generate_from_scratch_cases(schema=SCHEMA, options={})
        self.assertTrue(all(c["source"]["method"] == "from_scratch" for c in cases))

    def test_from_tools_empty_when_no_capabilities(self):
        cases = generate_from_tools_cases(schema=SCHEMA, capabilities=[], options={})
        self.assertEqual(cases, [])

    def test_from_tools_generates_one_case_per_capability(self):
        capabilities = [
            {"patternName": "join relationship", "complexity": 3},
            {"patternName": "group by aggregation", "complexity": 1},
        ]
        cases = generate_from_tools_cases(schema=SCHEMA, capabilities=capabilities, options={})
        self.assertEqual(len(cases), 2)
        patterns = {c["source"]["requiredPattern"] for c in cases}
        self.assertEqual(patterns, {"join relationship", "group by aggregation"})
        self.assertTrue(all(c["id"].startswith("from_tools__") for c in cases))

    def test_from_trajectory_empty_when_no_logs(self):
        cases = generate_from_trajectory_cases(schema=SCHEMA, trajectory_logs=[], options={})
        self.assertEqual(cases, [])

    def test_from_trajectory_evolves_logs(self):
        logs = [
            {"id": "log1", "userQuestion": "How many orders last month?", "agentSql": "SELECT COUNT(*) FROM orders"},
            {"id": "log2", "userQuestion": "What is total revenue?", "agentSql": "SELECT SUM(total_amount) FROM orders"},
        ]
        cases = generate_from_trajectory_cases(schema=SCHEMA, trajectory_logs=logs, options={})
        self.assertTrue(len(cases) >= 2)
        self.assertTrue(all(c["source"]["method"] == "from_trajectory" for c in cases))
        combined = [c for c in cases if "combine_questions" in c["source"].get("strategies", [])]
        self.assertEqual(len(combined), 1)

    def test_from_goldens_empty_when_no_goldens(self):
        cases = generate_from_goldens_cases(schema=SCHEMA, goldens=[], options={})
        self.assertEqual(cases, [])

    def test_from_goldens_produces_rephrase_and_constraint_variants(self):
        goldens = [{"id": "g1", "input": "How many customers are there?", "goldenSql": "SELECT COUNT(*) FROM customers"}]
        cases = generate_from_goldens_cases(schema=SCHEMA, goldens=goldens, options={})
        strategies = {s for c in cases for s in c["source"].get("strategies", [])}
        self.assertIn("rephrase", strategies)
        self.assertIn("add_constraint", strategies)


if __name__ == "__main__":
    unittest.main()
