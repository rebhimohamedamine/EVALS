from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional

from .algorithms.gepa import GEPA
from .prompt import Prompt
from .rewriter import Rewriter
from .scorer import Scorer


class BudgetExceededError(RuntimeError):
    code = "budget_exceeded"

    def __init__(self, message: str):
        super().__init__(message)


def _normalize_goldens(goldens: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [
        {**golden, "id": golden["id"] if golden.get("id") is not None else f"golden-{index}"}
        for index, golden in enumerate(goldens)
    ]


class _DefaultOptimizerModel:
    def __init__(self, model_callback: Callable[[Prompt, Dict[str, Any]], str]):
        self.model_callback = model_callback

    def generate(self, text: str) -> str:
        return self.model_callback(Prompt(text_template=text), {"id": "optimizer-model-default", "input": text, "groundTruth": ""})


class _WrappedOptimizerModel:
    def __init__(self, model: Any, on_call: Callable[[str], None], on_result: Callable[[str], None]):
        self.model = model
        self.on_call = on_call
        self.on_result = on_result

    def generate(self, text: str) -> str:
        self.on_call(text)
        output = self.model.generate(text)
        self.on_result(output)
        return output


class PromptOptimizer:
    def __init__(self, options: Dict[str, Any]):
        self.options = options
        self.optimization_report: Optional[Dict[str, Any]] = None
        self.usage = {"generationCalls": 0, "rewriteCalls": 0, "charsIn": 0, "charsOut": 0}

        model_callback = self._wrap_model_callback(options["modelCallback"])
        optimizer_model = self._wrap_optimizer_model(
            options.get("optimizerModel") or _DefaultOptimizerModel(options["modelCallback"])
        )

        self.scorer = Scorer({
            "dataset": options.get("dataset"),
            "goldens": _normalize_goldens(options["goldens"]) if options.get("goldens") is not None else None,
            "builtInMetrics": options.get("metrics"),
            "customMetrics": options.get("customMetrics"),
            "localMetrics": options.get("localMetrics"),
            "modelCallback": model_callback,
            "asyncConfig": options.get("asyncConfig"),
            "evalConfig": options.get("evalConfig"),
            "optimizerModel": optimizer_model,
        })
        self.rewriter = Rewriter(optimizer_model, options.get("mutationConfig"))
        self.algorithm = options.get("algorithm") or GEPA()
        self._configure_algorithm()

    def optimize(self, prompt: Prompt, goldens: Optional[List[Dict[str, Any]]] = None) -> Prompt:
        resolved_goldens = _normalize_goldens(goldens) if goldens is not None else self.scorer.resolve_goldens()
        if not resolved_goldens:
            raise ValueError("[PromptOptimizer] No dataset rows/goldens were provided")

        result = self.algorithm.execute(prompt, resolved_goldens)
        self.optimization_report = {**result["report"], "usage": dict(self.usage)}
        return result["bestPrompt"]

    def optimize_with_report(self, prompt: Prompt, goldens: Optional[List[Dict[str, Any]]] = None) -> Dict[str, Any]:
        best_prompt = self.optimize(prompt, goldens)
        return {"bestPrompt": best_prompt, "report": self.optimization_report}

    def get_usage(self) -> Dict[str, int]:
        return dict(self.usage)

    def _wrap_model_callback(self, callback: Callable[[Prompt, Dict[str, Any]], str]) -> Callable[[Prompt, Dict[str, Any]], str]:
        def wrapped(prompt: Prompt, golden: Dict[str, Any]) -> str:
            self._assert_generation_budget()
            self.usage["generationCalls"] += 1
            rendered = prompt.to_text()
            self.usage["charsIn"] += len(rendered) + len(golden.get("input") or "")
            output = callback(prompt, golden)
            self.usage["charsOut"] += len(output)
            return output

        return wrapped

    def _wrap_optimizer_model(self, model: Any) -> Any:
        def on_call(text: str) -> None:
            self._assert_rewrite_budget()
            self.usage["rewriteCalls"] += 1
            self.usage["charsIn"] += len(text)

        def on_result(output: str) -> None:
            self.usage["charsOut"] += len(output)

        return _WrappedOptimizerModel(model, on_call, on_result)

    def _assert_generation_budget(self) -> None:
        max_calls = (self.options.get("budget") or {}).get("maxGenerationCalls")
        if max_calls is not None and self.usage["generationCalls"] >= max_calls:
            raise BudgetExceededError(f"Generation budget exceeded ({max_calls} calls).")

    def _assert_rewrite_budget(self) -> None:
        max_calls = (self.options.get("budget") or {}).get("maxRewriteCalls")
        if max_calls is not None and self.usage["rewriteCalls"] >= max_calls:
            raise BudgetExceededError(f"Rewrite budget exceeded ({max_calls} calls).")

    def _configure_algorithm(self) -> None:
        def callback(event: Dict[str, Any]) -> None:
            display_config = self.options.get("displayConfig") or {}
            status_callback = display_config.get("statusCallback")
            if status_callback:
                status_callback(event)
            if display_config.get("verbose"):
                print("[prompt-optimizer]", event)

        self.algorithm.scorer = self.scorer
        self.algorithm._rewriter = self.rewriter
        self.algorithm.status_callback = callback


def optimize_prompt(options: Dict[str, Any]) -> Dict[str, Any]:
    optimizer = PromptOptimizer(options)
    return optimizer.optimize_with_report(options["prompt"])
