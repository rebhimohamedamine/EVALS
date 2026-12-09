from __future__ import annotations

from typing import Any, Dict, List, Optional

from ..utils import sequence_similarity

# Tips used by DeepEval MIPROv2 InstructionProposer for diversity.
INSTRUCTION_TIPS = [
    "Be concise and direct",
    "Use step-by-step reasoning",
    "Focus on clarity and precision",
    "Consider edge cases and exceptions",
    "Emphasize the required output format",
    "Prefer short answers when possible",
    "Stay faithful to the provided context",
    "Avoid unnecessary preamble",
    "Call out ambiguity explicitly",
    "Use examples only when they help",
    "Prioritize correctness over style",
    "Keep terminology consistent",
    "Make constraints easy to verify",
    "Handle empty or noisy inputs gracefully",
    "Prefer deterministic wording",
]


class InstructionProposer:
    def __init__(self, rewriter: Any):
        self.rewriter = rewriter

    def propose(self, *, prompt: Any, goldens: List[Dict[str, Any]], count: int, random: Optional[Any] = None) -> List[str]:
        labels: List[str] = []
        for golden in goldens:
            gt = golden.get("groundTruth")
            if gt and gt not in labels:
                labels.append(gt)
        labels = labels[:12]

        examples = "\n\n".join(f"Input: {g['input']}\nExpected: {g['groundTruth']}" for g in goldens[:5])

        tip_count = max(0, count - 1)
        if random is not None:
            tips = random.shuffle(list(INSTRUCTION_TIPS))[:tip_count]
        else:
            tips = INSTRUCTION_TIPS[:tip_count]

        proposals: List[str] = []
        for tip in tips:
            task_parts = [
                "Improve a prompt for an eval dataset.",
                f"Variation tip: {tip}",
                f"Observed labels/outputs: {', '.join(labels)}" if labels else "",
                f"Dataset examples:\n{examples}" if examples else "",
            ]
            task = "\n\n".join(part for part in task_parts if part)

            lines = self.rewriter.propose(1, task, prompt)
            for line in lines:
                if not line.strip():
                    continue
                if any(sequence_similarity(existing, line) > 0.9 for existing in proposals):
                    continue
                proposals.append(line.strip())
            if len(proposals) >= tip_count:
                break

        # Fallback: one bulk propose if tips produced nothing
        if not proposals:
            task_parts = [
                "Improve a prompt for an eval dataset.",
                f"Observed labels/outputs: {', '.join(labels)}" if labels else "",
                f"Dataset examples:\n{examples}" if examples else "",
            ]
            task = "\n\n".join(part for part in task_parts if part)
            return self.rewriter.propose(count, task, prompt)

        return proposals[:tip_count]
