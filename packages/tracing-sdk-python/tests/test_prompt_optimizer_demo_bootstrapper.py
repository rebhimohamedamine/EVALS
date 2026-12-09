from __future__ import annotations

import unittest
from unittest import mock

from evals.eval.prompt_optimizer.algorithms.demo_bootstrapper import DemoBootstrapper
from evals.eval.prompt_optimizer.prompt import Prompt
from evals.eval.prompt_optimizer.random import Random


def golden(id_: str):
    return {"id": id_, "input": f"input-{id_}", "groundTruth": f"gt-{id_}"}


class DemoBootstrapperBuildTests(unittest.TestCase):
    def test_returns_empty_string_when_count_is_0(self):
        bootstrapper = DemoBootstrapper(Random(1))
        self.assertEqual(bootstrapper.build([golden("1"), golden("2")], 0), "")

    def test_formats_requested_number_of_demos_as_input_output_blocks(self):
        bootstrapper = DemoBootstrapper(Random(3))
        goldens = [golden(str(i)) for i in range(1, 6)]

        demos = bootstrapper.build(goldens, 2)

        self.assertEqual(demos, "\n\n".join(["Input: input-1\nOutput: gt-1", "Input: input-5\nOutput: gt-5"]))


class DemoBootstrapperBootstrapTests(unittest.TestCase):
    def test_always_includes_0_shot_set_and_labeled_demos(self):
        bootstrapper = DemoBootstrapper(Random(1))
        scorer = mock.Mock()
        scorer.generate = mock.Mock(side_effect=lambda p, g: g["groundTruth"])
        scorer.all_metrics_passed = mock.Mock(return_value=True)

        sets = bootstrapper.bootstrap(
            prompt=Prompt(text_template="base {{input}}"),
            goldens=[golden("1"), golden("2"), golden("3")],
            scorer=scorer,
            max_bootstrapped=2,
            max_labeled=2,
            num_sets=2,
        )

        self.assertEqual(sets[0]["id"], "0-shot")
        self.assertEqual(sets[0]["demos"], [])
        self.assertEqual(len(sets), 3)
        self.assertTrue(any(demo["source"] == "labeled" for s in sets for demo in s["demos"]))


if __name__ == "__main__":
    unittest.main()
