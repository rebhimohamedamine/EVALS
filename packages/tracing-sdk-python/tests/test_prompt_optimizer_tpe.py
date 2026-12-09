from __future__ import annotations

import unittest

from evals.eval.prompt_optimizer.algorithms.tpe import sample_categorical_tpe
from evals.eval.prompt_optimizer.random import Random


class SampleCategoricalTpeTests(unittest.TestCase):
    def test_explores_uniformly_when_observations_are_scarce(self):
        random = Random(1)
        picks = set()
        for _ in range(20):
            picks.add(sample_categorical_tpe(
                n=4, observations=[{"index": 0, "score": 1}], random=random, min_observations=3,
            ))
        self.assertGreater(len(picks), 1)

    def test_prefers_high_scoring_categories_after_enough_observations(self):
        random = Random(42)
        observations = (
            [{"index": 2, "score": 0.95}] * 8
            + [{"index": 0, "score": 0.1}] * 8
            + [{"index": 1, "score": 0.2}] * 4
        )
        counts = [0, 0, 0]
        for _ in range(80):
            pick = sample_categorical_tpe(n=3, observations=observations, random=random, gamma=0.25, min_observations=2)
            counts[pick] += 1
        self.assertGreater(counts[2], counts[0])
        self.assertGreater(counts[2], counts[1])


if __name__ == "__main__":
    unittest.main()
