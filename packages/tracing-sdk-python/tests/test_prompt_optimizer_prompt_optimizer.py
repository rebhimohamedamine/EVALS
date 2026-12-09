from __future__ import annotations

import unittest
from unittest import mock

from evals.eval.prompt_optimizer.prompt import Prompt
from evals.eval.prompt_optimizer.prompt_optimizer import PromptOptimizer, optimize_prompt
from evals.eval.prompt_optimizer.random import Random


def fake_algorithm(result):
    algorithm = mock.Mock()
    algorithm.name = "FakeAlgorithm"
    algorithm.random = Random(1)
    algorithm.scorer = {}
    algorithm._rewriter = {}
    algorithm.execute = mock.Mock(return_value=result)
    return algorithm


GOLDENS = [{"id": "g0", "input": "input-0", "groundTruth": "gt-0"}]
PROMPT = Prompt(text_template="base")


def fake_report(best_id="candidate-1"):
    return {
        "optimizationId": "opt-1",
        "algorithm": "FakeAlgorithm",
        "bestId": best_id,
        "acceptedIterations": [],
        "parents": {"candidate-0": None},
        "scores": {},
        "prompts": {"candidate-0": PROMPT.to_json()},
    }


ZERO_USAGE = {"generationCalls": 0, "rewriteCalls": 0, "charsIn": 0, "charsOut": 0}


class PromptOptimizerConstructionTests(unittest.TestCase):
    def test_wires_scorer_and_rewriter_into_algorithm_before_optimize_is_called(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})

        PromptOptimizer({
            "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        self.assertIsNotNone(algorithm.scorer)
        self.assertIsNotNone(algorithm._rewriter)
        self.assertTrue(callable(algorithm.status_callback))

    def test_forwards_status_events_to_display_config_status_callback(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})
        status_callback = mock.Mock()

        PromptOptimizer({
            "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()),
            "algorithm": algorithm, "displayConfig": {"statusCallback": status_callback},
        })

        event = {"type": "start", "algorithm": "FakeAlgorithm", "optimizationId": "opt-1"}
        algorithm.status_callback(event)

        status_callback.assert_called_once_with(event)

    def test_logs_to_console_only_when_verbose_true(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})

        with mock.patch("builtins.print") as log_spy:
            PromptOptimizer({
                "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()),
                "algorithm": algorithm, "displayConfig": {"verbose": True},
            })
            event = {"type": "start", "algorithm": "FakeAlgorithm", "optimizationId": "opt-1"}
            algorithm.status_callback(event)
            log_spy.assert_called_once_with("[prompt-optimizer]", event)

    def test_does_not_log_when_verbose_false_or_unset(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})

        with mock.patch("builtins.print") as log_spy:
            PromptOptimizer({
                "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
            })
            algorithm.status_callback({"type": "start", "algorithm": "FakeAlgorithm", "optimizationId": "opt-1"})
            log_spy.assert_not_called()


class PromptOptimizerOptimizeTests(unittest.TestCase):
    def test_resolves_goldens_via_scorer_when_none_passed_and_passes_to_execute(self):
        report = fake_report()
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": report})
        optimizer = PromptOptimizer({
            "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        best = optimizer.optimize(PROMPT)

        algorithm.execute.assert_called_once_with(PROMPT, GOLDENS)
        self.assertIs(best, PROMPT)
        self.assertEqual(optimizer.optimization_report, {**report, "usage": ZERO_USAGE})

    def test_uses_explicitly_passed_goldens_instead_of_resolving(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})
        optimizer = PromptOptimizer({
            "goldens": [{"id": "configured", "input": "x", "groundTruth": "y"}],
            "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })
        explicit_goldens = [{"id": "explicit", "input": "a", "groundTruth": "b"}]

        optimizer.optimize(PROMPT, explicit_goldens)

        algorithm.execute.assert_called_once_with(PROMPT, explicit_goldens)

    def test_throws_when_resolved_goldens_empty_without_calling_execute(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})
        optimizer = PromptOptimizer({
            "goldens": [], "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        with self.assertRaisesRegex(ValueError, "No dataset rows/goldens were provided"):
            optimizer.optimize(PROMPT)
        algorithm.execute.assert_not_called()

    def test_throws_when_explicit_empty_goldens_given_even_with_configured_dataset(self):
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": fake_report()})
        optimizer = PromptOptimizer({
            "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        with self.assertRaisesRegex(ValueError, "No dataset rows/goldens were provided"):
            optimizer.optimize(PROMPT, [])


class PromptOptimizerOptimizeWithReportTests(unittest.TestCase):
    def test_returns_best_prompt_and_stored_report_together(self):
        report = fake_report("candidate-2")
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": report})
        optimizer = PromptOptimizer({
            "goldens": GOLDENS, "modelCallback": mock.Mock(), "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        result = optimizer.optimize_with_report(PROMPT)

        self.assertIs(result["bestPrompt"], PROMPT)
        self.assertEqual(result["report"], {**report, "usage": ZERO_USAGE})
        self.assertEqual(result["report"]["bestId"], "candidate-2")


class OptimizePromptFunctionTests(unittest.TestCase):
    def test_constructs_optimizer_and_returns_optimize_with_report(self):
        report = fake_report("candidate-5")
        algorithm = fake_algorithm({"bestPrompt": PROMPT, "report": report})

        result = optimize_prompt({
            "prompt": PROMPT, "goldens": GOLDENS, "modelCallback": mock.Mock(),
            "optimizerModel": mock.Mock(generate=mock.Mock()), "algorithm": algorithm,
        })

        algorithm.execute.assert_called_once_with(PROMPT, GOLDENS)
        self.assertIs(result["bestPrompt"], PROMPT)
        self.assertEqual(result["report"], {**report, "usage": ZERO_USAGE})


if __name__ == "__main__":
    unittest.main()
