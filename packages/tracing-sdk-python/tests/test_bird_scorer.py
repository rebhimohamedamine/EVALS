from __future__ import annotations

import unittest

from evals.eval.benchmarks.bird.bird_scorer import (
    bird_keyword_coverage,
    extract_select_columns,
    extract_sql_keywords,
    normalize_sql,
)


class BirdScorerTests(unittest.TestCase):
    def test_normalize_sql_strips_comments_and_lowercases(self):
        sql = "SELECT id, name -- comment\nFROM users;  "
        self.assertEqual(normalize_sql(sql), "select id, name from users")

    def test_normalize_sql_strips_block_comments(self):
        sql = "SELECT id /* inline */ FROM users"
        self.assertEqual(normalize_sql(sql), "select id from users")

    def test_extract_select_columns(self):
        sql = 'SELECT a, "b" AS bee, c FROM t'
        self.assertEqual(extract_select_columns(sql), ["a", "b", "c"])

    def test_extract_select_columns_empty_without_select(self):
        self.assertEqual(extract_select_columns("not sql at all"), [])

    def test_extract_sql_keywords_matches_uppercased_presence(self):
        sql = "SELECT a FROM t WHERE x = 1 GROUP BY a ORDER BY a LIMIT 5"
        keywords = extract_sql_keywords(sql)
        for expected in ("WHERE", "GROUP BY", "ORDER BY", "LIMIT"):
            self.assertIn(expected, keywords)

    def test_bird_keyword_coverage_full_match(self):
        golden = "SELECT a FROM t WHERE x = 1 GROUP BY a"
        generated = "SELECT a FROM t WHERE x = 1 GROUP BY a"
        self.assertEqual(bird_keyword_coverage(generated, golden), 1.0)

    def test_bird_keyword_coverage_partial_match(self):
        golden = "SELECT a FROM t WHERE x = 1 GROUP BY a"
        generated = "SELECT a FROM t WHERE x = 1"
        coverage = bird_keyword_coverage(generated, golden)
        self.assertGreater(coverage, 0)
        self.assertLess(coverage, 1)

    def test_bird_keyword_coverage_no_golden_keywords_returns_one(self):
        self.assertEqual(bird_keyword_coverage("anything", "not really sql"), 1.0)

    def test_bird_keyword_coverage_extracts_sql_from_fenced_code_block(self):
        golden = "SELECT a FROM t GROUP BY a"
        generated = "Here you go:\n```sql\nSELECT a FROM t GROUP BY a\n```"
        self.assertEqual(bird_keyword_coverage(generated, golden), 1.0)


if __name__ == "__main__":
    unittest.main()
