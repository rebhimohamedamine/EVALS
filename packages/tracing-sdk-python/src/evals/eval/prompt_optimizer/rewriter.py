from __future__ import annotations

import json
import re
from typing import Any, Callable, Dict, List, Optional

from .prompt import Prompt
from .random import Random
from .utils import prompts_equivalent


def _try_parse_json_object(raw: str) -> Optional[Dict[str, Any]]:
    trimmed = raw.strip()
    fenced = re.sub(r"^```(?:json)?", "", trimmed, flags=re.IGNORECASE)
    fenced = re.sub(r"```$", "", fenced, flags=re.IGNORECASE).strip()
    candidates = [fenced]
    first_brace = fenced.find("{")
    last_brace = fenced.rfind("}")
    if first_brace >= 0 and last_brace > first_brace:
        candidates.append(fenced[first_brace : last_brace + 1])

    for candidate in candidates:
        try:
            value = json.loads(candidate)
        except json.JSONDecodeError:
            continue
        if isinstance(value, dict):
            return value
    return None


class Rewriter:
    def __init__(self, optimizer_model: Any, config: Optional[Dict[str, Any]] = None):
        self.optimizer_model = optimizer_model
        self.config = config or {}
        self.random = Random(self.config.get("seed", 1))

    def rewrite_from_diagnosis(self, old_prompt: Prompt, diagnosis: Dict[str, Any]) -> Prompt:
        """DeepEval-style rewrite driven by a ScorerDiagnosis dict
        ({"failures", "successes", "analysis", "results"}). Asks for
        structured JSON {"revisedPrompt", "rationale"?} with plain-text
        fallback."""
        if not (diagnosis.get("analysis") or "").strip():
            return old_prompt

        rewritten = self.optimizer_model.generate("\n".join([
            "Revise the prompt using the evaluation diagnosis.",
            "Preserve all template variables exactly (e.g. {{input}}).",
            'Return JSON only: {"revisedPrompt":"...","rationale":"..."}',
            "No markdown fences.",
            "",
            "Failures:",
            diagnosis.get("failures") or "(none)",
            "",
            "Successes:",
            diagnosis.get("successes") or "(none)",
            "",
            "Analysis:",
            diagnosis["analysis"],
            "",
            "Evaluation snippets:",
            "\n\n---\n\n".join(diagnosis.get("results") or []) or "(none)",
            "",
            "Original prompt:",
            old_prompt.to_text(),
        ]))

        next_prompt = old_prompt.clone_with_text(self.extract_revised_prompt(rewritten))
        if prompts_equivalent(old_prompt, next_prompt):
            return old_prompt
        return next_prompt

    def rewrite(self, prompt: Prompt, instruction: Optional[str] = None) -> Prompt:
        """Deprecated: prefer rewrite_from_diagnosis for GEPA. Kept for MIPRO propose helpers."""
        return self.rewrite_from_diagnosis(prompt, {
            "failures": "",
            "successes": "",
            "analysis": instruction if instruction is not None else self._default_instruction(),
            "results": [],
        })

    def propose(self, count: int, task: str, prompt: Prompt) -> List[str]:
        raw = self.optimizer_model.generate("\n".join([
            f"Propose {count} distinct prompt instructions for this task.",
            'Return JSON only: {"instructions":["..."]}',
            "Each instruction must be a complete system-style prompt fragment.",
            "No markdown fences.",
            "",
            f"Task: {task}",
            "",
            "Current prompt:",
            prompt.to_text(),
        ]))

        proposals = self.extract_instructions(raw, count)
        return proposals if proposals else [self._clean(raw)]

    def extract_revised_prompt(self, raw: str) -> str:
        parsed = _try_parse_json_object(raw)
        if parsed and isinstance(parsed.get("revisedPrompt"), str):
            return self._clean(parsed["revisedPrompt"])
        # Tolerate models that return { prompt: "..." }
        if parsed and isinstance(parsed.get("prompt"), str):
            return self._clean(parsed["prompt"])
        return self._clean(raw)

    def extract_instructions(self, raw: str, count: int) -> List[str]:
        parsed = _try_parse_json_object(raw)
        if parsed and isinstance(parsed.get("instructions"), list):
            items = [item.strip() for item in parsed["instructions"] if isinstance(item, str)]
            return [item for item in items if item][:count]

        lines = [re.sub(r"^\s*(?:[-*]|\d+[.)])\s*", "", line).strip() for line in raw.split("\n")]
        return [line for line in lines if line][:count]

    def _clean(self, text: str) -> str:
        max_chars = self.config.get("maxChars", 4096)
        cleaned = text.strip()
        cleaned = re.sub(r"^```(?:text|prompt|json)?", "", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"```$", "", cleaned, flags=re.IGNORECASE).strip()
        return cleaned[:max_chars]

    def _default_instruction(self) -> str:
        choices = [
            "Make the prompt more explicit and robust.",
            "Clarify the output format and constraints.",
            "Improve classification boundaries and edge-case handling.",
            "Reduce ambiguity while preserving concise behavior.",
        ]
        return self.random.pick(choices)
