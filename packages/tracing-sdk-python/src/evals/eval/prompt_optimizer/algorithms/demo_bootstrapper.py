from __future__ import annotations

from typing import Any, Dict, List, TypedDict

from ..random import Random


class DemoExample(TypedDict):
    input: str
    output: str
    source: str  # "labeled" | "bootstrapped"
    goldenId: str


class DemoSet(TypedDict):
    id: str
    demos: List[DemoExample]


class DemoBootstrapper:
    def __init__(self, random: Random):
        self.random = random

    def build(self, goldens: List[Dict[str, Any]], count: int) -> str:
        """Legacy helper used by older MIPRO path / tests."""
        if count <= 0 or not goldens:
            return ""
        chosen = self.random.shuffle(goldens)[:count]
        return "\n\n".join(f"Input: {g['input']}\nOutput: {g['groundTruth']}" for g in chosen)

    def bootstrap(
        self, *, prompt: Any, goldens: List[Dict[str, Any]], scorer: Any, max_bootstrapped: int, max_labeled: int, num_sets: int
    ) -> List[DemoSet]:
        """DeepEval-style bootstrap: labeled demos from groundTruth + verified
        bootstrapped demos from model outputs that pass metrics. Always
        includes a 0-shot (empty) set."""
        labeled: List[DemoExample] = []
        bootstrapped: List[DemoExample] = []
        shuffled = self.random.shuffle(goldens)
        attempt_limit = min(len(shuffled), max(max_bootstrapped * 3, max_bootstrapped + max_labeled))

        for i in range(attempt_limit):
            golden = shuffled[i]
            ground_truth = golden.get("groundTruth")
            if ground_truth and len(labeled) < max_labeled * num_sets:
                labeled.append({"input": golden["input"], "output": ground_truth, "source": "labeled", "goldenId": golden["id"]})

            if len(bootstrapped) >= max_bootstrapped * num_sets:
                continue

            try:
                actual = scorer.generate(prompt, golden)
                passed = scorer.all_metrics_passed(prompt, {**golden, "groundTruth": ground_truth})
                # Prefer metric pass; if we have an actual and groundTruth, also accept
                # exact/normalized match as a weak fallback when no metrics exist.
                ok = passed or (bool(ground_truth) and actual.strip().lower() == ground_truth.strip().lower())
                if ok and actual.strip():
                    bootstrapped.append({"input": golden["input"], "output": actual.strip(), "source": "bootstrapped", "goldenId": golden["id"]})
            except Exception:  # noqa: BLE001
                pass  # skip failed generations

        sets: List[DemoSet] = [{"id": "0-shot", "demos": []}]
        for i in range(num_sets):
            demos: List[DemoExample] = []
            used: set = set()

            def take(pool: List[DemoExample], max_count: int) -> None:
                candidates = [demo for demo in self.random.shuffle(pool) if demo["goldenId"] not in used]
                for demo in candidates[:max_count]:
                    used.add(demo["goldenId"])
                    demos.append(demo)

            take(bootstrapped, max_bootstrapped)
            take(labeled, max_labeled)
            sets.append({"id": f"demo-set-{i + 1}", "demos": demos})
        return sets
