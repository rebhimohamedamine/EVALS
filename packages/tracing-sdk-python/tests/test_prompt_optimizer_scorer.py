from __future__ import annotations

import time
import unittest
from unittest import mock

from evals.eval.client import EvalClient
from evals.eval.prompt_optimizer.prompt import Prompt
from evals.eval.prompt_optimizer.scorer import Scorer


def golden(id_: str, **overrides):
    base = {"id": id_, "input": f"input-{id_}", "groundTruth": f"gt-{id_}"}
    base.update(overrides)
    return base


PROMPT = Prompt(text_template="Classify: {{input}}")


def _patch_client_method(name):
    return mock.patch.object(EvalClient, name, autospec=True)


class ResolveGoldensTests(unittest.TestCase):
    def test_returns_raw_goldens_when_no_dataset_provided(self):
        goldens = [golden("1"), golden("2")]
        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "x"})
        self.assertEqual(scorer.resolve_goldens(), goldens)

    def test_returns_empty_list_when_neither_dataset_nor_goldens_provided(self):
        scorer = Scorer({"modelCallback": lambda p, g: "x"})
        self.assertEqual(scorer.resolve_goldens(), [])

    def test_pushes_then_pulls_remotely_when_dataset_provided_and_backend_not_disabled(self):
        dataset = mock.Mock()
        dataset.pull.return_value = [golden("1")]
        scorer = Scorer({"dataset": dataset, "modelCallback": lambda p, g: "x", "evalConfig": {"baseUrl": "http://backend.example"}})

        result = scorer.resolve_goldens()

        dataset.push.assert_called_once_with(base_url="http://backend.example", project_id=None)
        dataset.pull.assert_called_once_with(local=False, base_url="http://backend.example")
        self.assertEqual(result, [golden("1")])

    def test_skips_push_and_pulls_locally_when_use_backend_false(self):
        dataset = mock.Mock()
        dataset.pull.return_value = [golden("1")]
        scorer = Scorer({"dataset": dataset, "modelCallback": lambda p, g: "x", "evalConfig": {"useBackend": False}})

        scorer.resolve_goldens()

        dataset.push.assert_not_called()
        dataset.pull.assert_called_once_with(local=True, base_url=None)


class ScorePromptLocalMetricsTests(unittest.TestCase):
    def test_calls_model_callback_for_every_golden_and_aggregates_local_metric_scores(self):
        goldens = [golden("1"), golden("2")]
        calls = []

        def model_callback(p, g):
            calls.append(g)
            return f"output-for-{g['id']}"

        def exact_match_score(args):
            return 1 if args["actual"] == f"output-for-{args['expected'].replace('gt-', '')}" else 0

        scorer = Scorer({
            "goldens": goldens, "modelCallback": model_callback,
            "localMetrics": [{"name": "exact_match", "score": exact_match_score}],
        })
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)

        self.assertEqual(len(calls), 2)
        self.assertEqual(calls[0], goldens[0])
        self.assertEqual(calls[1], goldens[1])
        self.assertEqual(result["candidateId"], "candidate-0")
        self.assertEqual(len(result["scores"]), 2)
        first = result["scores"][0]
        self.assertEqual(first["goldenId"], "1")
        self.assertEqual(first["input"], "input-1")
        self.assertEqual(first["expectedOutput"], "gt-1")
        self.assertEqual(first["actualOutput"], "output-for-1")
        self.assertEqual(first["scoresByMetric"], {"exact_match": 1})
        self.assertEqual(first["aggregate"], 1)

    def test_clamps_out_of_range_scores_into_0_1(self):
        goldens = [golden("1")]
        scorer = Scorer({
            "goldens": goldens, "modelCallback": lambda p, g: "output",
            "localMetrics": [
                {"name": "overshoot", "score": lambda args: 1.5},
                {"name": "undershoot", "score": lambda args: -0.5},
            ],
        })
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)
        self.assertEqual(result["scores"][0]["scoresByMetric"], {"overshoot": 1, "undershoot": 0})
        self.assertEqual(result["scores"][0]["aggregate"], 0.5)

    def test_turns_thrown_error_in_local_metric_into_score_0_with_message_as_detail(self):
        goldens = [golden("1")]

        def flaky(args):
            raise RuntimeError("boom")

        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output", "localMetrics": [{"name": "flaky", "score": flaky}]})
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)
        metric = next(m for m in result["scores"][0]["metrics"] if m["name"] == "flaky")
        self.assertEqual(metric["score"], 0)
        self.assertEqual(metric["passed"], False)
        self.assertEqual(metric["detail"], "boom")

    def test_runs_golden_attached_and_global_custom_metrics_numeric_and_dict_returns(self):
        numeric_metric = {"name": "numeric", "fn": lambda actual, expected: 0.9}
        detailed_metric = {"name": "detailed", "fn": lambda actual, expected: {"score": 0.4, "detail": "partial match"}}
        goldens = [golden("1", customMetrics=[numeric_metric])]

        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output", "customMetrics": [detailed_metric]})
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)

        metrics = result["scores"][0]["metrics"]
        numeric = next(m for m in metrics if m["name"] == "numeric")
        self.assertEqual(numeric["score"], 0.9)
        self.assertTrue(numeric["passed"])
        self.assertNotIn("detail", numeric)
        detailed = next(m for m in metrics if m["name"] == "detailed")
        self.assertEqual(detailed["score"], 0.4)
        self.assertFalse(detailed["passed"])
        self.assertEqual(detailed["detail"], "partial match")

    def test_catches_error_thrown_by_custom_metric_fn(self):
        def failing(actual, expected):
            raise RuntimeError("custom boom")

        goldens = [golden("1")]
        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output", "customMetrics": [{"name": "failing-custom", "fn": failing}]})
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)
        metric = result["scores"][0]["metrics"][0]
        self.assertEqual(metric["score"], 0)
        self.assertFalse(metric["passed"])
        self.assertEqual(metric["detail"], "custom boom")

    def test_returns_aggregate_0_when_no_metrics_configured(self):
        goldens = [golden("1")]
        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output"})
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)
        self.assertEqual(result["scores"][0]["aggregate"], 0)
        self.assertEqual(result["aggregate"], 0)


class ScorePromptConcurrencyTests(unittest.TestCase):
    def test_defaults_to_concurrency_1_no_overlap_golden_order(self):
        goldens = [golden("1"), golden("2"), golden("3")]
        state = {"active": 0}
        call_order = []

        def model_callback(p, g):
            state["active"] += 1
            if state["active"] > 1:
                raise RuntimeError("overlap detected")
            time.sleep(0.005)
            call_order.append(g["id"])
            state["active"] -= 1
            return "output"

        scorer = Scorer({"goldens": goldens, "modelCallback": model_callback})
        scorer.score_prompt("candidate-0", PROMPT, goldens)
        self.assertEqual(call_order, ["1", "2", "3"])

    def test_runs_up_to_max_concurrent_calls_in_parallel(self):
        goldens = [golden("1"), golden("2"), golden("3"), golden("4")]
        state = {"active": 0, "max_active": 0}
        lock = mock.Mock()

        import threading
        real_lock = threading.Lock()

        def model_callback(p, g):
            with real_lock:
                state["active"] += 1
                state["max_active"] = max(state["max_active"], state["active"])
            time.sleep(0.015)
            with real_lock:
                state["active"] -= 1
            return "output"

        scorer = Scorer({"goldens": goldens, "modelCallback": model_callback, "asyncConfig": {"maxConcurrent": 2}})
        scorer.score_prompt("candidate-0", PROMPT, goldens)
        self.assertEqual(state["max_active"], 2)


class AggregateTests(unittest.TestCase):
    def test_returns_mean_aggregate_across_candidate_scores(self):
        goldens = [golden("1"), golden("2")]
        scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output"})
        result = scorer.score_prompt("candidate-0", PROMPT, goldens)
        self.assertEqual(scorer.aggregate(result["scores"]), result["aggregate"])

    def test_returns_0_for_empty_scores_array(self):
        scorer = Scorer({"goldens": [], "modelCallback": lambda p, g: "x"})
        self.assertEqual(scorer.aggregate([]), 0)


class BackendMetricsTests(unittest.TestCase):
    def test_never_constructs_backend_call_when_no_built_in_metrics(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            goldens = [golden("1")]
            scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output"})
            scorer.score_prompt("candidate-0", PROMPT, goldens)
            find_or_create.assert_not_called()
            start_run.assert_not_called()
            execute_inline.assert_not_called()

    def test_skips_backend_even_with_built_in_metrics_when_use_backend_false(self):
        with _patch_client_method("find_or_create_dataset") as find_or_create:
            goldens = [golden("1")]
            scorer = Scorer({
                "goldens": goldens, "modelCallback": lambda p, g: "output",
                "builtInMetrics": {"overall": ["exact_match"]},
                "evalConfig": {"useBackend": False, "datasetName": "ds"},
            })
            scorer.score_prompt("candidate-0", PROMPT, goldens)
            find_or_create.assert_not_called()

    def test_auto_generates_dataset_name_when_none_provided(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("upload_examples") as upload_examples,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            find_or_create.return_value = "dataset-auto"
            upload_examples.return_value = ["ex-1"]
            start_run.return_value = "run-auto"
            execute_inline.return_value = {"avgScore": 1, "results": [{"exampleId": "ex-1", "metrics": []}]}

            goldens = [golden("1")]
            scorer = Scorer({"goldens": goldens, "modelCallback": lambda p, g: "output", "builtInMetrics": {"overall": ["exact_match"]}})
            scorer.score_prompt("candidate-0", PROMPT, goldens)

            call_args = find_or_create.call_args.args
            self.assertTrue(call_args[1].startswith("prompt-optimizer-"))
            self.assertEqual(call_args[2], "Prompt optimizer dataset")
            self.assertIsNone(call_args[3])
            self.assertIsNone(call_args[4])
            self.assertIsNone(call_args[5])

    def test_prepares_dataset_starts_run_executes_inline_and_maps_results_in_order(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("upload_examples") as upload_examples,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            find_or_create.return_value = "dataset-abc"
            upload_examples.return_value = ["ex-1", "ex-2"]
            start_run.return_value = "run-xyz"
            execute_inline.return_value = {
                "runId": "run-xyz", "total": 2, "passed": 2, "failed": 0, "avgScore": 1,
                "results": [
                    {"exampleId": "ex-1", "metrics": [{"name": "exact_match", "category": "backend", "score": 1, "passed": True}]},
                    {"exampleId": "ex-2", "metrics": [{"metric": "exact_match", "category": "backend", "score": 0, "passed": False}]},
                ],
            }

            goldens = [golden("1"), golden("2")]
            scorer = Scorer({
                "goldens": goldens, "modelCallback": lambda p, g: f"output-{g['id']}",
                "builtInMetrics": {"overall": ["exact_match"]},
                "evalConfig": {"datasetName": "feelings", "baseUrl": "http://backend.example"},
            })
            result = scorer.score_prompt("candidate-0", PROMPT, goldens)

            find_or_create.assert_called_once_with(mock.ANY, "feelings", "Prompt optimizer dataset", None, None, None)
            upload_examples.assert_called_once_with(mock.ANY, "dataset-abc", [
                {"input": g["input"], "groundTruth": g["groundTruth"], "context": None, "helpers": None, "expectedTools": None, "metadata": {"caseId": g["id"]}}
                for g in goldens
            ])
            start_run_kwargs = start_run.call_args.args[1]
            self.assertEqual(start_run_kwargs["datasetId"], "dataset-abc")
            self.assertEqual(start_run_kwargs["metrics"], {"overall": ["exact_match"]})
            self.assertTrue(start_run_kwargs["agentVersion"].startswith("prompt-optimizer-"))
            execute_inline.assert_called_once_with(mock.ANY, "run-xyz", [
                {"exampleId": "ex-1", "generatedOutput": "output-1", "customMetrics": []},
                {"exampleId": "ex-2", "generatedOutput": "output-2", "customMetrics": []},
            ])

            self.assertEqual(result["scores"][0]["scoresByMetric"], {"exact_match": 1})
            self.assertEqual(result["scores"][1]["scoresByMetric"], {"exact_match": 0})

    def test_falls_back_to_unknown_when_backend_metric_has_neither_name_nor_metric(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("upload_examples") as upload_examples,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            find_or_create.return_value = "dataset-abc"
            upload_examples.return_value = ["ex-1"]
            start_run.return_value = "run-xyz"
            execute_inline.return_value = {
                "runId": "run-xyz", "total": 1, "passed": 1, "failed": 0, "avgScore": 1,
                "results": [{"exampleId": "ex-1", "metrics": [{"category": "backend", "score": 1, "passed": True}]}],
            }
            goldens = [golden("1")]
            scorer = Scorer({
                "goldens": goldens, "modelCallback": lambda p, g: "output",
                "builtInMetrics": {"overall": ["exact_match"]}, "evalConfig": {"datasetName": "feelings"},
            })
            result = scorer.score_prompt("candidate-0", PROMPT, goldens)
            self.assertEqual(result["scores"][0]["scoresByMetric"], {"(unknown)": 1})

    def test_uses_eval_config_agent_version_instead_of_generated_default(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("upload_examples") as upload_examples,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            find_or_create.return_value = "dataset-abc"
            upload_examples.return_value = ["ex-1"]
            start_run.return_value = "run-xyz"
            execute_inline.return_value = {
                "runId": "run-xyz", "total": 1, "passed": 1, "failed": 0, "avgScore": 1,
                "results": [{"exampleId": "ex-1", "metrics": []}],
            }
            goldens = [golden("1")]
            scorer = Scorer({
                "goldens": goldens, "modelCallback": lambda p, g: "output",
                "builtInMetrics": {"overall": ["exact_match"]},
                "evalConfig": {"datasetName": "feelings", "agentVersion": "v-fixed"},
            })
            scorer.score_prompt("candidate-0", PROMPT, goldens)
            self.assertEqual(start_run.call_args.args[1]["agentVersion"], "v-fixed")

    def test_prepares_backend_dataset_only_once_across_repeated_calls(self):
        with (
            _patch_client_method("find_or_create_dataset") as find_or_create,
            _patch_client_method("upload_examples") as upload_examples,
            _patch_client_method("start_run") as start_run,
            _patch_client_method("execute_inline") as execute_inline,
        ):
            find_or_create.return_value = "dataset-abc"
            upload_examples.return_value = ["ex-1"]
            start_run.return_value = "run-xyz"
            execute_inline.return_value = {
                "runId": "run-xyz", "total": 1, "passed": 1, "failed": 0, "avgScore": 1,
                "results": [{"exampleId": "ex-1", "metrics": []}],
            }
            goldens = [golden("1")]
            scorer = Scorer({
                "goldens": goldens, "modelCallback": lambda p, g: "output",
                "builtInMetrics": {"overall": ["exact_match"]}, "evalConfig": {"datasetName": "feelings"},
            })
            scorer.score_prompt("candidate-0", PROMPT, goldens)
            scorer.score_prompt("candidate-1", PROMPT, goldens)

            self.assertEqual(find_or_create.call_count, 1)
            self.assertEqual(upload_examples.call_count, 1)
            self.assertEqual(start_run.call_count, 2)


if __name__ == "__main__":
    unittest.main()
