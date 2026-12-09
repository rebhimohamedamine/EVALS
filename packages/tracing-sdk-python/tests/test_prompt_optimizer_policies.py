from __future__ import annotations

import unittest

from evals.eval.prompt_optimizer.policies import (
    GEPA_MIN_DELTA,
    frequency_weights,
    is_dominated,
    pareto_frontier,
    pick_best_with_ties,
    select_prompt_configuration_pareto,
)
from evals.eval.prompt_optimizer.random import Random
from evals.eval.prompt_optimizer.utils import mean_of_all, split_goldens


class IsDominatedTests(unittest.TestCase):
    def test_detects_strict_domination_with_min_delta_0(self):
        self.assertTrue(is_dominated([0.6, 0.55, 0.5], [0.75, 0.7, 0.65], GEPA_MIN_DELTA))

    def test_keeps_specialists_mutually_non_dominated(self):
        self.assertFalse(is_dominated([0.9, 0.6, 0.7], [0.7, 0.8, 0.7], GEPA_MIN_DELTA))
        self.assertFalse(is_dominated([0.7, 0.8, 0.7], [0.9, 0.6, 0.7], GEPA_MIN_DELTA))

    def test_treats_equal_vectors_as_non_dominating(self):
        self.assertFalse(is_dominated([0.5, 0.5], [0.5, 0.5], GEPA_MIN_DELTA))


class ParetoFrontierTests(unittest.TestCase):
    def test_keeps_non_dominated_specialists(self):
        table = {
            "p0": [0.6, 0.55, 0.5],
            "p1": [0.75, 0.7, 0.65],
            "p2": [0.65, 0.85, 0.55],
            "p3": [0.6, 0.6, 0.8],
        }
        frontier = sorted(pareto_frontier(list(table.keys()), table, GEPA_MIN_DELTA))
        self.assertEqual(frontier, ["p1", "p2", "p3"])


class SelectPromptConfigurationParetoTests(unittest.TestCase):
    def test_samples_only_from_global_frontier(self):
        table = {"root": [0.5, 0.5], "a": [0.9, 0.2], "b": [0.2, 0.9]}
        random = Random(1)
        picked = set()
        for _ in range(40):
            picked.add(select_prompt_configuration_pareto(table, random))
        self.assertNotIn("root", picked)
        self.assertIn("a", picked)
        self.assertIn("b", picked)


class FrequencyWeightsTests(unittest.TestCase):
    def test_counts_wins_on_global_frontier(self):
        weights = frequency_weights({"a": [0.9, 0.1], "b": [0.1, 0.9]})
        self.assertGreater(weights["a"], 0)
        self.assertGreater(weights["b"], 0)


class PickBestWithTiesTests(unittest.TestCase):
    def test_prefers_children_when_policy_is_prefer_child(self):
        result = pick_best_with_ties(
            totals={"root": 0.8, "child": 0.8},
            parents_by_id={"root": None, "child": "root"},
            random=Random(1),
            policy="prefer_child",
        )
        self.assertEqual(result["chosenId"], "child")


class SplitGoldensTests(unittest.TestCase):
    def test_always_leaves_at_least_one_feedback_example(self):
        goldens = [
            {"id": "1", "input": "a", "groundTruth": "a"},
            {"id": "2", "input": "b", "groundTruth": "b"},
            {"id": "3", "input": "c", "groundTruth": "c"},
        ]
        d_feedback, d_pareto = split_goldens(goldens, 10, Random(2))
        self.assertEqual(len(d_pareto), 2)
        self.assertEqual(len(d_feedback), 1)


class MeanOfAllTests(unittest.TestCase):
    def test_averages_scores(self):
        self.assertAlmostEqual(mean_of_all([1, 0.5, 0]), 0.5)


if __name__ == "__main__":
    unittest.main()
