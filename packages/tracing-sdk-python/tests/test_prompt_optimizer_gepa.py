from __future__ import annotations

import unittest
from unittest import mock

from evals.eval.prompt_optimizer.algorithms.gepa import GEPA
from evals.eval.prompt_optimizer.prompt import Prompt


def rows(values):
    return [
        {
            "goldenId": f"g{index}",
            "goldenIndex": index,
            "input": f"input-{index}",
            "expectedOutput": f"gt-{index}",
            "actualOutput": "out",
            "scoresByMetric": {"m": aggregate},
            "aggregate": aggregate,
            "metrics": [{"name": "m", "category": "custom", "score": aggregate, "passed": aggregate >= 0.8}],
        }
        for index, aggregate in enumerate(values)
    ]


def make_scorer(*, by_config=None, by_prompt_text=None):
    by_config = by_config or {}

    def score_prompt(candidate_id, prompt, goldens):
        if candidate_id in by_config:
            vector = by_config[candidate_id]
        elif by_prompt_text:
            vector = by_prompt_text(prompt.to_text())
        else:
            vector = [0.5 for _ in goldens]
        sliced = list(vector[: len(goldens)])
        while len(sliced) < len(goldens):
            sliced.append(0.5)
        scores = rows(sliced)
        return {
            "candidateId": candidate_id,
            "scores": scores,
            "aggregate": sum(r["aggregate"] for r in scores) / len(scores),
        }

    scorer = mock.Mock()
    scorer.score_prompt = mock.Mock(side_effect=score_prompt)

    def score_minibatch(cfg, minibatch):
        result = scorer.score_prompt(cfg["id"], cfg["prompts"]["__module__"], minibatch)
        return result["aggregate"]

    scorer.score_minibatch = mock.Mock(side_effect=score_minibatch)
    scorer.get_minibatch_feedback = mock.Mock(return_value={
        "failures": "weak format", "successes": "ok tone", "analysis": "Make the output format stricter.", "results": [],
    })
    return scorer


def make_rewriter(mutated_texts):
    state = {"i": 0}

    def rewrite_from_diagnosis(prompt, diagnosis):
        index = min(state["i"], len(mutated_texts) - 1)
        next_text = mutated_texts[index] if mutated_texts else f"{prompt.to_text()}+mut"
        state["i"] += 1
        return Prompt(text_template=next_text)

    rewriter = mock.Mock()
    rewriter.rewrite_from_diagnosis = mock.Mock(side_effect=rewrite_from_diagnosis)
    return rewriter


GOLDENS = [
    {"id": "g0", "input": "a", "groundTruth": "A"},
    {"id": "g1", "input": "b", "groundTruth": "B"},
    {"id": "g2", "input": "c", "groundTruth": "C"},
]


class GepaTests(unittest.TestCase):
    def test_requires_at_least_2_goldens(self):
        gepa = GEPA({"iterations": 1, "seed": 1})
        gepa.scorer = make_scorer()
        gepa._rewriter = make_rewriter(["x"])
        with self.assertRaisesRegex(ValueError, "at least 2 goldens"):
            gepa.execute(Prompt(text_template="base"), [GOLDENS[0]])

    def test_accepts_child_that_improves_minibatch_and_is_non_dominated(self):
        def by_prompt_text(text):
            return [0.9, 0.9, 0.9] if "child-best" in text else [0.4, 0.4, 0.4]

        scorer = make_scorer(by_prompt_text=by_prompt_text)
        events = []
        gepa = GEPA({"iterations": 3, "paretoSize": 2, "minibatchSize": 1, "patience": 3, "seed": 1})
        gepa.scorer = scorer
        gepa._rewriter = make_rewriter(["child-best"])
        gepa.status_callback = events.append

        result = gepa.execute(Prompt(text_template="base"), GOLDENS)

        self.assertEqual(events[0]["type"], "start")
        self.assertEqual(events[0]["algorithm"], "GEPA")
        self.assertTrue(any(e["type"] == "accepted" for e in events))
        self.assertIsNotNone(result["report"]["paretoScores"])
        self.assertGreaterEqual(len(result["report"]["paretoScores"]), 1)
        self.assertTrue(result["report"]["bestId"])
        self.assertEqual(events[-1]["type"], "done")

    def test_skips_children_that_do_not_improve_minibatch_score(self):
        scorer = make_scorer(by_prompt_text=lambda text: [0.5, 0.5, 0.5])
        # Force minibatch: parent then child worse -> skip
        call_state = {"n": 0}

        def score_minibatch(cfg, minibatch):
            call_state["n"] += 1
            return 0.5 if call_state["n"] == 1 else 0.4

        scorer.score_minibatch = mock.Mock(side_effect=score_minibatch)

        events = []
        gepa = GEPA({"iterations": 2, "paretoSize": 1, "minibatchSize": 1, "patience": 5, "seed": 2})
        gepa.scorer = scorer
        gepa._rewriter = make_rewriter(["mut-a", "mut-b"])
        gepa.status_callback = events.append

        gepa.execute(Prompt(text_template="base"), GOLDENS)

        self.assertTrue(any(e["type"] == "skipped" for e in events))
        self.assertFalse(any(e["type"] == "accepted" for e in events))

    def test_early_stops_after_patience_consecutive_pareto_rejections(self):
        def by_prompt_text(text):
            # Children are dominated by root on every dim
            return [0.9, 0.9, 0.9] if text == "base" else [0.1, 0.1, 0.1]

        scorer = make_scorer(by_prompt_text=by_prompt_text)

        def score_minibatch(cfg, minibatch):
            return 0.2 if cfg["prompts"]["__module__"].to_text() == "base" else 0.9

        scorer.score_minibatch = mock.Mock(side_effect=score_minibatch)

        events = []
        gepa = GEPA({"iterations": 10, "paretoSize": 2, "minibatchSize": 1, "patience": 2, "seed": 3})
        gepa.scorer = scorer
        gepa._rewriter = make_rewriter(["c1", "c2", "c3", "c4"])
        gepa.status_callback = events.append

        gepa.execute(Prompt(text_template="base"), GOLDENS)

        self.assertTrue(any(e["type"] == "phase" and e.get("phase") == "early_stop" for e in events))
        self.assertGreaterEqual(sum(1 for e in events if e["type"] == "rejected"), 2)

    def test_records_pareto_scores_and_parents_on_report(self):
        def by_prompt_text(text):
            return [0.95, 0.95] if "better" in text else [0.3, 0.3]

        scorer = make_scorer(by_prompt_text=by_prompt_text)
        gepa = GEPA({"iterations": 2, "paretoSize": 2, "minibatchSize": 1, "seed": 4})
        gepa.scorer = scorer
        gepa._rewriter = make_rewriter(["better-prompt"])

        result = gepa.execute(Prompt(text_template="base"), GOLDENS[:2])
        report = result["report"]

        self.assertIsNone(report["parents"]["candidate-0"])
        self.assertGreater(len(report.get("paretoScores") or {}), 0)
        self.assertEqual(report["algorithm"], "GEPA")


if __name__ == "__main__":
    unittest.main()
