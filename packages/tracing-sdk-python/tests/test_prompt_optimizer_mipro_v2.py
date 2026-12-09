from __future__ import annotations

import unittest
from unittest import mock

from evals.eval.prompt_optimizer.algorithms.mipro_v2 import MIPROv2
from evals.eval.prompt_optimizer.prompt import Prompt


def fake_scorer(aggregate_by_text):
    def score_prompt(candidate_id, prompt, goldens):
        aggregate = aggregate_by_text(prompt.to_text())
        scores = [
            {
                "goldenId": g["id"], "goldenIndex": index, "input": g["input"], "expectedOutput": g["groundTruth"],
                "actualOutput": "out", "scoresByMetric": {"m": aggregate}, "aggregate": aggregate,
                "metrics": [{"name": "m", "category": "custom", "score": aggregate, "passed": aggregate >= 0.8}],
            }
            for index, g in enumerate(goldens)
        ]
        return {"candidateId": candidate_id, "scores": scores, "aggregate": aggregate}

    scorer = mock.Mock()
    scorer.score_prompt = mock.Mock(side_effect=score_prompt)
    scorer.generate = mock.Mock(side_effect=lambda p, g: g["groundTruth"])
    scorer.all_metrics_passed = mock.Mock(return_value=True)
    return scorer


def fake_rewriter(instructions):
    rewriter = mock.Mock()
    rewriter.propose = mock.Mock(return_value=list(instructions))
    rewriter.rewrite = mock.Mock()
    rewriter.rewrite_from_diagnosis = mock.Mock()
    return rewriter


GOLDENS = [
    {"id": "g0", "input": "a", "groundTruth": "A"},
    {"id": "g1", "input": "b", "groundTruth": "B"},
    {"id": "g2", "input": "c", "groundTruth": "C"},
]


class MiproV2Tests(unittest.TestCase):
    def test_emits_proposal_bootstrap_and_search_phases(self):
        scorer = fake_scorer(lambda text: 0.5)
        rewriter = fake_rewriter(["instr-A", "instr-B"])
        events = []
        mipro = MIPROv2({
            "numCandidates": 3, "numTrials": 2, "minibatchSize": 2,
            "minibatchFullEvalSteps": 1, "numDemonstrationSets": 2, "seed": 1,
        })
        mipro.scorer = scorer
        mipro._rewriter = rewriter
        mipro.status_callback = events.append

        mipro.execute(Prompt(text_template="base"), GOLDENS)

        phases = [e["phase"] for e in events if e["type"] == "phase"]
        self.assertEqual(phases, ["instruction_proposal", "demo_bootstrap", "search"])
        self.assertEqual(events[0]["type"], "start")
        self.assertEqual(events[0]["algorithm"], "MIPROv2")
        self.assertEqual(events[-1]["type"], "done")

    def test_keeps_full_eval_archive_and_can_accept_improvements(self):
        call_count = {"n": 0}

        def score_prompt(candidate_id, prompt, goldens):
            call_count["n"] += 1
            aggregate = 0.4 if candidate_id == "candidate-0" else 0.95
            scores = [
                {
                    "goldenId": g["id"], "goldenIndex": index, "input": g["input"], "expectedOutput": g["groundTruth"],
                    "actualOutput": "out", "scoresByMetric": {"m": aggregate}, "aggregate": aggregate,
                    "metrics": [{"name": "m", "category": "custom", "score": aggregate, "passed": True}],
                }
                for index, g in enumerate(goldens)
            ]
            return {"candidateId": candidate_id, "scores": scores, "aggregate": aggregate}

        scorer = mock.Mock()
        scorer.score_prompt = mock.Mock(side_effect=score_prompt)
        scorer.generate = mock.Mock(side_effect=lambda p, g: g["groundTruth"])
        scorer.all_metrics_passed = mock.Mock(return_value=True)
        rewriter = fake_rewriter(["instr-win"])

        mipro = MIPROv2({
            "numCandidates": 2, "numTrials": 2, "minibatchSize": 2, "minibatchFullEvalSteps": 1,
            "numDemonstrationSets": 1, "maxBootstrappedDemos": 1, "maxLabeledDemos": 1, "seed": 2, "epsilon": 1,
        })
        mipro.scorer = scorer
        mipro._rewriter = rewriter

        result = mipro.execute(Prompt(text_template="base"), GOLDENS)
        report = result["report"]

        self.assertGreater(len(report.get("paretoScores") or {}), 0)
        self.assertGreater(len(report["acceptedIterations"]), 0)
        self.assertGreater(call_count["n"], 1)

    def test_always_includes_seed_instruction_via_baseline_scoring(self):
        scorer = fake_scorer(lambda text: 0.5)
        rewriter = fake_rewriter(["other"])
        mipro = MIPROv2({"numCandidates": 2, "numTrials": 1, "minibatchFullEvalSteps": 1, "seed": 3})
        mipro.scorer = scorer
        mipro._rewriter = rewriter

        mipro.execute(Prompt(text_template="seed-prompt"), GOLDENS)

        scorer.score_prompt.assert_called()
        first_call_args = scorer.score_prompt.call_args_list[0].args
        self.assertEqual(first_call_args[0], "candidate-0")
        self.assertEqual(first_call_args[1].to_text(), "seed-prompt")


if __name__ == "__main__":
    unittest.main()
