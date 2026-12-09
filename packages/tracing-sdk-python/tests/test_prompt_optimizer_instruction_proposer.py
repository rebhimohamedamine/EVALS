from __future__ import annotations

import unittest
from unittest import mock

from evals.eval.prompt_optimizer.algorithms.instruction_proposer import InstructionProposer
from evals.eval.prompt_optimizer.prompt import Prompt
from evals.eval.prompt_optimizer.random import Random
from evals.eval.prompt_optimizer.rewriter import Rewriter


def golden(id_: str, ground_truth: str):
    return {"id": id_, "input": f"input-{id_}", "groundTruth": ground_truth}


def rewriter_with_fake_propose(result=None):
    if result is None:
        result = ["proposal"]
    rewriter = Rewriter(mock.Mock(generate=mock.Mock()))
    propose_spy = mock.Mock(return_value=result)
    rewriter.propose = propose_spy
    return rewriter, propose_spy


class InstructionProposerTests(unittest.TestCase):
    def test_requests_tip_driven_variants_and_returns_proposals(self):
        rewriter, propose_spy = rewriter_with_fake_propose(["a"])
        proposer = InstructionProposer(rewriter)
        prompt = Prompt(text_template="base")
        goldens = [golden("1", "happy"), golden("2", "sad")]

        result = proposer.propose(prompt=prompt, goldens=goldens, count=3, random=Random(1))

        propose_spy.assert_called()
        first_call_args = propose_spy.call_args_list[0].args
        self.assertEqual(first_call_args[0], 1)
        self.assertIn("Variation tip:", str(first_call_args[1]))
        self.assertGreater(len(result), 0)

    def test_falls_back_to_bulk_propose_when_tip_proposals_empty(self):
        rewriter = Rewriter(mock.Mock(generate=mock.Mock()))

        def fake_propose(count, task, prompt):
            # Tip-driven calls request count=1; bulk fallback requests count=params.count
            if count > 1:
                return ["fallback-a", "fallback-b"]
            return []

        propose_spy = mock.Mock(side_effect=fake_propose)
        rewriter.propose = propose_spy
        proposer = InstructionProposer(rewriter)

        result = proposer.propose(prompt=Prompt(text_template="base"), goldens=[], count=2, random=Random(1))

        self.assertEqual(result, ["fallback-a", "fallback-b"])
        propose_spy.assert_called()

    def test_includes_observed_labels_in_tip_task_when_goldens_exist(self):
        rewriter, propose_spy = rewriter_with_fake_propose(["x"])
        proposer = InstructionProposer(rewriter)

        proposer.propose(
            prompt=Prompt(text_template="base"),
            goldens=[golden("1", "happy"), golden("2", "sad")],
            count=2,
            random=Random(2),
        )

        first_call_args = propose_spy.call_args_list[0].args
        self.assertIn("Observed labels/outputs: happy, sad", str(first_call_args[1]))


if __name__ == "__main__":
    unittest.main()
