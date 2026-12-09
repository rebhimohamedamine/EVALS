from __future__ import annotations

import json
import unittest
from unittest import mock

from evals.eval.prompt_optimizer.prompt import Prompt
from evals.eval.prompt_optimizer.rewriter import Rewriter


class FakeOptimizerModel:
    def __init__(self, response: str):
        self.response = response
        self.generate = mock.Mock(side_effect=lambda text: response)


class RewriteFromDiagnosisTests(unittest.TestCase):
    def test_returns_original_prompt_when_analysis_empty(self):
        optimizer_model = FakeOptimizerModel("should not be used")
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="base")

        result = rewriter.rewrite_from_diagnosis(prompt, {
            "failures": "", "successes": "", "analysis": "   ", "results": [],
        })

        self.assertIs(result, prompt)
        optimizer_model.generate.assert_not_called()

    def test_rewrites_using_diagnosis_fields(self):
        optimizer_model = FakeOptimizerModel(json.dumps({"revisedPrompt": "Revised {{input}}", "rationale": "tighter"}))
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="Classify: {{input}}")

        result = rewriter.rewrite_from_diagnosis(prompt, {
            "failures": "bad format", "successes": "ok tone", "analysis": "Tighten the format.", "results": ["snippet"],
        })

        called_with = optimizer_model.generate.call_args.args[0]
        self.assertIn("Tighten the format.", called_with)
        self.assertIn("bad format", called_with)
        self.assertIn("revisedPrompt", called_with)
        self.assertEqual(result.to_text(), "Revised {{input}}")

    def test_falls_back_to_plain_text_when_json_missing(self):
        optimizer_model = FakeOptimizerModel("Plain revised {{input}}")
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="Classify: {{input}}")

        result = rewriter.rewrite_from_diagnosis(prompt, {
            "failures": "", "successes": "", "analysis": "x", "results": [],
        })

        self.assertEqual(result.to_text(), "Plain revised {{input}}")


class RewriteCompatTests(unittest.TestCase):
    def test_maps_instruction_into_diagnosis_analysis(self):
        optimizer_model = FakeOptimizerModel(json.dumps({"revisedPrompt": "Rewritten prompt text."}))
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="Classify: {{input}}")

        result = rewriter.rewrite(prompt, "Be more concise.")

        called_with = optimizer_model.generate.call_args.args[0]
        self.assertIn("Be more concise.", called_with)
        self.assertEqual(result.to_text(), "Rewritten prompt text.")

    def test_strips_markdown_code_fences_from_response(self):
        optimizer_model = FakeOptimizerModel("```text\nCleaned instructions here.\n```")
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="base")

        result = rewriter.rewrite(prompt, "x")

        self.assertEqual(result.to_text(), "Cleaned instructions here.")

    def test_truncates_response_to_mutation_config_max_chars(self):
        optimizer_model = FakeOptimizerModel("0123456789")
        rewriter = Rewriter(optimizer_model, {"maxChars": 5})
        prompt = Prompt(text_template="base")

        result = rewriter.rewrite(prompt, "x")

        self.assertEqual(result.to_text(), "01234")


class ProposeTests(unittest.TestCase):
    def test_parses_json_instructions_array(self):
        optimizer_model = FakeOptimizerModel(json.dumps({
            "instructions": ["Be precise and return only the label.", "Clarify allowed categories."],
        }))
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="base")

        proposals = rewriter.propose(4, "Classify feelings", prompt)

        self.assertEqual(proposals, ["Be precise and return only the label.", "Clarify allowed categories."])

    def test_falls_back_to_line_splitting_when_json_missing(self):
        optimizer_model = FakeOptimizerModel("\n".join([
            "- Be precise and return only the label.",
            "* Clarify allowed categories.",
            "1. Ask for exactly one word.",
            "2) Avoid punctuation in the answer.",
        ]))
        rewriter = Rewriter(optimizer_model)
        prompt = Prompt(text_template="base")

        proposals = rewriter.propose(4, "Classify feelings", prompt)

        self.assertEqual(proposals, [
            "Be precise and return only the label.",
            "Clarify allowed categories.",
            "Ask for exactly one word.",
            "Avoid punctuation in the answer.",
        ])


if __name__ == "__main__":
    unittest.main()
