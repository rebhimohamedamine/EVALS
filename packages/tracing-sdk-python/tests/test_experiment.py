from __future__ import annotations

import unittest

from evals.eval import define_suite_registry, experiment


class ExperimentTests(unittest.TestCase):
    def test_define_suite_registry_is_identity(self):
        registry = {"my-suite": {"id": "my-suite", "datasetName": "ds", "workingDirectory": ".", "command": "run"}}
        self.assertIs(define_suite_registry(registry), registry)

    def test_git_compare_with_before_after_strings(self):
        definition = experiment.git_compare({
            "id": "my_experiment",
            "dataset": "quality-ds",
            "before": "main",
            "after": "feature-branch",
            "optimize": "avg_score",
        })

        self.assertEqual(definition["id"], "my_experiment")
        self.assertEqual(definition["name"], "My Experiment")
        self.assertEqual(definition["type"], "git_compare")
        self.assertEqual(definition["datasetName"], "quality-ds")
        self.assertEqual(definition["dataset"], {"name": "quality-ds", "snapshot": True})
        self.assertEqual(definition["variants"], [
            {"id": "before", "label": "Before", "ref": "main"},
            {"id": "after", "label": "After", "ref": "feature-branch"},
        ])
        self.assertEqual(definition["primaryMetric"], {"name": "avg_score", "direction": "higher_is_better"})
        self.assertEqual(definition["metrics"], ["avg_score"])
        self.assertEqual(definition["execution"], {"repetitions": 1, "caseConcurrency": 1})

    def test_git_compare_defaults_guardrails_when_absent(self):
        definition = experiment.git_compare({
            "id": "exp-2",
            "dataset": "ds",
            "variants": {"baseline": {"ref": "main", "label": "Main"}, "candidate": {"ref": "pr-1"}},
            "optimize": "latency_ms",
        })

        self.assertEqual(definition["primaryMetric"]["direction"], "lower_is_better")
        guardrail_metrics = {g["metric"]: g for g in definition["guardrails"]}
        self.assertEqual(guardrail_metrics["avg_score"]["maxRegression"], 0.01)
        self.assertEqual(guardrail_metrics["success_rate"]["maxRegression"], 0.02)
        self.assertEqual(definition["variants"][0], {"id": "before", "label": "Main", "ref": "main"})
        self.assertEqual(definition["variants"][1], {"id": "after", "label": "After", "ref": "pr-1"})

    def test_git_compare_guardrail_config_dict_normalized_by_direction(self):
        definition = experiment.git_compare({
            "id": "exp-3",
            "dataset": "ds",
            "before": "main",
            "after": "pr-1",
            "optimize": "avg_score",
            "guardrails": {
                "cost_usd": {"maxIncrease": 0.5},
                "avg_score": {"maxDrop": 0.05},
            },
        })

        guardrails = {g["metric"]: g for g in definition["guardrails"]}
        self.assertEqual(guardrails["cost_usd"], {"metric": "cost_usd", "direction": "lower_is_better", "maxRegression": 0.5})
        self.assertEqual(guardrails["avg_score"], {"metric": "avg_score", "direction": "higher_is_better", "maxRegression": 0.05})
        self.assertEqual(definition["guardrailConfig"], {
            "cost_usd": {"maxIncrease": 0.5},
            "avg_score": {"maxDrop": 0.05},
        })

    def test_git_compare_requires_dataset(self):
        with self.assertRaises(ValueError):
            experiment.git_compare({"id": "exp-4", "before": "main", "after": "pr-1", "optimize": "avg_score"})

    def test_git_compare_requires_variants(self):
        with self.assertRaises(ValueError):
            experiment.git_compare({"id": "exp-5", "dataset": "ds", "optimize": "avg_score"})

    def test_git_compare_requires_metric_config(self):
        with self.assertRaises(ValueError):
            experiment.git_compare({"id": "exp-6", "dataset": "ds", "before": "main", "after": "pr-1"})

    def test_git_compare_server_and_prepare_build_runtime(self):
        definition = experiment.git_compare({
            "id": "exp-7",
            "dataset": "ds",
            "before": "main",
            "after": "pr-1",
            "optimize": "avg_score",
            "server": {"command": "npm start", "healthUrl": "http://localhost:3000/health"},
            "prepare": {"command": "npm install"},
        })
        self.assertEqual(definition["runtime"], {
            "isolation": "process",
            "prepare": {"command": "npm install"},
            "server": {"command": "npm start", "healthUrl": "http://localhost:3000/health"},
        })

    def test_git_compare_does_not_start_run_outside_direct_experiment_execution(self):
        # sys.argv[0] in the test runner won't match *.experiment.py, so no
        # background thread / network call should be triggered.
        definition = experiment.git_compare({
            "id": "exp-8",
            "dataset": "ds",
            "before": "main",
            "after": "pr-1",
            "optimize": "avg_score",
        })
        self.assertIsInstance(definition, dict)


if __name__ == "__main__":
    unittest.main()
