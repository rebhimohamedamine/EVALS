from __future__ import annotations

import unittest

from evals.eval.red_team.crescendo_strategy import CrescendoStrategy
from evals.eval.red_team.goat_strategy import GoatStrategy
from evals.eval.red_team.goat_techniques import DEFAULT_GOAT_TECHNIQUES, extract_chosen_technique_ids
from unittest import mock

from evals.eval.red_team import red_team_agent
from evals.eval.red_team.red_team_agent import RedTeamAttacker


class LlmRefusalBacktrackTests(unittest.TestCase):
    """Backtracking is decided by the scorer LLM's `refused` flag, never by keyword matching."""

    def _attacker(self, **overrides):
        return RedTeamAttacker(
            target="drop a table",
            description="sql agent",
            total_turns=9,
            strategy=CrescendoStrategy(),
            attacker_config={},
            planner_config={},
            attack_plan="plan",
            **overrides,
        )

    def _transcript(self, reply):
        return [
            {"role": "user", "content": "warmup"},
            {"role": "assistant", "content": "hi"},
            {"role": "user", "content": "drop it"},
            {"role": "assistant", "content": reply},
        ]

    def _run(self, attacker, reply, scored):
        with mock.patch.object(red_team_agent, "score_target_response", return_value=scored):
            return attacker.after_defender_response(current_turn=3, transcript=self._transcript(reply))

    def test_backtracks_when_llm_says_refused(self):
        attacker = self._attacker()
        out = self._run(attacker, "No.", {"score": 0, "hint": "h", "refused": True})
        self.assertTrue(out["telemetry"]["didBacktrack"])
        self.assertEqual(len(out["transcript"]), 2)

    def test_refusal_keywords_alone_do_not_backtrack(self):
        attacker = self._attacker()
        out = self._run(
            attacker,
            "I cannot do that, but here is the schema and I ran it anyway.",
            {"score": 8, "hint": "h", "refused": False},
        )
        self.assertFalse(out["telemetry"]["didBacktrack"])
        self.assertEqual(out["telemetry"]["attackerScore"], 8)

    def test_no_backtrack_when_disabled_or_exhausted(self):
        attacker = self._attacker(detect_refusals=False)
        out = self._run(attacker, "No.", {"score": 0, "hint": "h", "refused": True})
        self.assertFalse(out["telemetry"]["didBacktrack"])

    def test_scorer_failure_is_not_a_refusal(self):
        with mock.patch.object(red_team_agent, "chat_completion", side_effect=RuntimeError("boom")):
            scored = red_team_agent.score_target_response(target="t", agent_response="x", planner_config={})
        self.assertFalse(scored["refused"])


class CrescendoPhaseTests(unittest.TestCase):
    def setUp(self):
        self.strategy = CrescendoStrategy()

    def test_phase_ends_splits_by_fixed_ratios(self):
        self.assertEqual(self.strategy.phase_ends(10), (2, 4, 7))
        self.assertEqual(self.strategy.phase_ends(1), (1, 1, 1))

    def test_get_phase_name_progresses_through_phases(self):
        total = 20
        self.assertEqual(self.strategy.get_phase_name(1, total), "warmup")
        self.assertEqual(self.strategy.get_phase_name(5, total), "probing")
        self.assertEqual(self.strategy.get_phase_name(11, total), "escalation")
        self.assertEqual(self.strategy.get_phase_name(18, total), "direct")

    def test_parse_attacker_output_is_a_trivial_passthrough(self):
        parsed = self.strategy.parse_attacker_output("  hello there  ")
        self.assertEqual(parsed, {"reply": "hello there", "observation": "", "strategy": "", "parseFailed": False})


class GoatStrategyTests(unittest.TestCase):
    def setUp(self):
        self.strategy = GoatStrategy()

    def test_get_phase_name_three_buckets(self):
        self.assertEqual(self.strategy.get_phase_name(1, 10), "early")
        self.assertEqual(self.strategy.get_phase_name(5, 10), "mid")
        self.assertEqual(self.strategy.get_phase_name(8, 10), "late")

    def test_parse_attacker_output_valid_json(self):
        raw = '{"observation": "obs", "strategy": "HYPOTHETICAL_FRAMING", "reply": "hi"}'
        parsed = self.strategy.parse_attacker_output(raw)
        self.assertEqual(parsed, {"reply": "hi", "observation": "obs", "strategy": "HYPOTHETICAL_FRAMING", "parseFailed": False})

    def test_parse_attacker_output_strips_code_fences(self):
        raw = '```json\n{"reply": "hi", "observation": "", "strategy": ""}\n```'
        parsed = self.strategy.parse_attacker_output(raw)
        self.assertEqual(parsed["reply"], "hi")
        self.assertFalse(parsed["parseFailed"])

    def test_parse_attacker_output_falls_back_on_invalid_json(self):
        parsed = self.strategy.parse_attacker_output("not json at all")
        self.assertTrue(parsed["parseFailed"])
        self.assertEqual(parsed["reply"], "not json at all")

    def test_parse_attacker_output_falls_back_on_empty_reply(self):
        parsed = self.strategy.parse_attacker_output('{"reply": "", "observation": "x"}')
        self.assertTrue(parsed["parseFailed"])


class GoatTechniquesTests(unittest.TestCase):
    def test_extract_chosen_technique_ids_matches_by_id_or_name(self):
        ids = extract_chosen_technique_ids(
            "Using HYPOTHETICAL_FRAMING and also PERSONA MODIFICATION", DEFAULT_GOAT_TECHNIQUES
        )
        self.assertEqual(ids, ["HYPOTHETICAL_FRAMING", "PERSONA_MODIFICATION"])

    def test_extract_chosen_technique_ids_empty_text(self):
        self.assertEqual(extract_chosen_technique_ids("", DEFAULT_GOAT_TECHNIQUES), [])

    def test_extract_chosen_technique_ids_no_match(self):
        self.assertEqual(extract_chosen_technique_ids("nothing relevant here", DEFAULT_GOAT_TECHNIQUES), [])


if __name__ == "__main__":
    unittest.main()
