from __future__ import annotations

import unittest

from evals.eval.prompt_optimizer.prompt import Prompt


class PromptTextTemplateTests(unittest.TestCase):
    def test_stores_text_template_and_leaves_messages_none(self):
        prompt = Prompt(text_template="Classify: {{input}}")
        self.assertEqual(prompt.text_template, "Classify: {{input}}")
        self.assertIsNone(prompt.messages_template)

    def test_to_text_returns_raw_text_template(self):
        prompt = Prompt(text_template="Classify: {{input}}")
        self.assertEqual(prompt.to_text(), "Classify: {{input}}")

    def test_interpolate_substitutes_simple_var(self):
        prompt = Prompt(text_template="Text: {{input}}")
        rendered = prompt.interpolate({"input": "hello"})
        self.assertEqual(rendered.to_text(), "Text: hello")
        self.assertIsNot(rendered, prompt)

    def test_interpolate_resolves_dotted_paths(self):
        prompt = Prompt(text_template="Name: {{user.name}}")
        rendered = prompt.interpolate({"user": {"name": "Ada"}})
        self.assertEqual(rendered.to_text(), "Name: Ada")

    def test_interpolate_leaves_placeholder_untouched_when_value_undefined(self):
        prompt = Prompt(text_template="Text: {{missing}}")
        rendered = prompt.interpolate({"input": "hello"})
        self.assertEqual(rendered.to_text(), "Text: {{missing}}")

    def test_interpolate_leaves_placeholder_untouched_when_value_null(self):
        prompt = Prompt(text_template="Text: {{value}}")
        rendered = prompt.interpolate({"value": None})
        self.assertEqual(rendered.to_text(), "Text: {{value}}")

    def test_interpolate_leaves_placeholder_when_intermediate_segment_not_object(self):
        prompt = Prompt(text_template="Name: {{user.name}}")
        rendered = prompt.interpolate({"user": "not-an-object"})
        self.assertEqual(rendered.to_text(), "Name: {{user.name}}")

    def test_interpolate_coerces_non_string_values_to_strings(self):
        prompt = Prompt(text_template="Count: {{count}}")
        rendered = prompt.interpolate({"count": 3})
        self.assertEqual(rendered.to_text(), "Count: 3")

    def test_clone_with_text_replaces_text_template_entirely(self):
        prompt = Prompt(text_template="old text")
        cloned = prompt.clone_with_text("new text")
        self.assertEqual(cloned.to_text(), "new text")
        self.assertEqual(cloned.text_template, "new text")
        self.assertIsNone(cloned.messages_template)

    def test_to_json_round_trips_text_template(self):
        prompt = Prompt(text_template="hello {{input}}")
        self.assertEqual(prompt.to_json(), {"textTemplate": "hello {{input}}"})


class PromptMessagesTemplateTests(unittest.TestCase):
    def test_stores_messages_template_and_leaves_text_none(self):
        prompt = Prompt(messages_template=[
            {"role": "system", "content": "You classify text."},
            {"role": "user", "content": "{{input}}"},
        ])
        self.assertIsNone(prompt.text_template)
        self.assertEqual(prompt.messages_template, [
            {"role": "system", "content": "You classify text."},
            {"role": "user", "content": "{{input}}"},
        ])

    def test_defensively_clones_messages_so_later_mutation_does_not_leak_in(self):
        messages = [{"role": "system", "content": "original"}]
        prompt = Prompt(messages_template=messages)
        messages[0]["content"] = "mutated"
        messages.append({"role": "user", "content": "extra"})
        self.assertEqual(prompt.messages_template, [{"role": "system", "content": "original"}])

    def test_to_text_joins_role_content_pairs_with_newlines(self):
        prompt = Prompt(messages_template=[
            {"role": "system", "content": "You classify text."},
            {"role": "user", "content": "Text: {{input}}"},
        ])
        self.assertEqual(prompt.to_text(), "system: You classify text.\nuser: Text: {{input}}")

    def test_interpolate_substitutes_in_every_message_and_preserves_roles(self):
        prompt = Prompt(messages_template=[
            {"role": "system", "content": "You classify text."},
            {"role": "user", "content": "Text: {{input}}"},
        ])
        rendered = prompt.interpolate({"input": "I am happy"})
        self.assertEqual(rendered.messages_template, [
            {"role": "system", "content": "You classify text."},
            {"role": "user", "content": "Text: I am happy"},
        ])

    def test_clone_with_text_wraps_new_text_as_single_system_message(self):
        prompt = Prompt(messages_template=[{"role": "user", "content": "{{input}}"}])
        cloned = prompt.clone_with_text("rewritten instructions")
        self.assertEqual(cloned.messages_template, [{"role": "system", "content": "rewritten instructions"}])
        self.assertIsNone(cloned.text_template)

    def test_to_json_round_trips_messages_template(self):
        prompt = Prompt(messages_template=[{"role": "user", "content": "{{input}}"}])
        self.assertEqual(prompt.to_json(), {"messagesTemplate": [{"role": "user", "content": "{{input}}"}]})


if __name__ == "__main__":
    unittest.main()
