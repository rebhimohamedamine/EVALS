from __future__ import annotations

import concurrent.futures
import json
import math
import re
import time
from datetime import datetime, timezone
from typing import Any, Callable, Dict, List, Optional

from ..client import EvalClient
from .prompt_configuration import DEFAULT_MODULE_ID
from .utils import mean_of_all


def _now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _clamp_score(score: Any) -> float:
    try:
        value = float(score)
    except (TypeError, ValueError):
        return 0
    if not math.isfinite(value):
        return 0
    return max(0.0, min(1.0, value))


def _map_with_concurrency(items: List[Any], concurrency: int, worker: Callable[[Any, int], Any]) -> List[Any]:
    safe_concurrency = max(1, min(concurrency, len(items) or 1))
    results: List[Any] = [None] * len(items)
    if not items:
        return results

    if safe_concurrency == 1:
        for index, item in enumerate(items):
            results[index] = worker(item, index)
        return results

    with concurrent.futures.ThreadPoolExecutor(max_workers=safe_concurrency) as executor:
        future_to_index = {executor.submit(worker, item, index): index for index, item in enumerate(items)}
        for future in concurrent.futures.as_completed(future_to_index):
            index = future_to_index[future]
            results[index] = future.result()
    return results


def _pick_prompt(configuration: Dict[str, Any]) -> Any:
    prompts = configuration["prompts"]
    if DEFAULT_MODULE_ID in prompts:
        return prompts[DEFAULT_MODULE_ID]
    return next(iter(prompts.values()))


def _coerce_str(value: Any, default: str) -> str:
    return str(value) if value is not None else default


def _parse_diagnosis_json(raw: str) -> Dict[str, str]:
    match = re.search(r"\{[\s\S]*\}", raw)
    if match:
        try:
            parsed = json.loads(match.group(0))
            if isinstance(parsed, dict):
                return {
                    "failures": _coerce_str(parsed.get("failures"), ""),
                    "successes": _coerce_str(parsed.get("successes"), ""),
                    "analysis": _coerce_str(parsed.get("analysis"), raw.strip()),
                }
        except json.JSONDecodeError:
            pass
    return {"failures": "", "successes": "", "analysis": raw.strip() or "Improve the prompt based on weak examples."}


def _has_built_in_metrics(metrics: Dict[str, Any]) -> bool:
    return any(len(metrics.get(key) or []) > 0 for key in ("sql", "chart", "tool", "overall", "span", "trace", "session"))


class Scorer:
    def __init__(self, options: Dict[str, Any]):
        self.options = options
        self.optimizer_model = options.get("optimizerModel")
        self.prepared: Optional[Dict[str, Any]] = None

    def resolve_goldens(self) -> List[Dict[str, Any]]:
        dataset = self.options.get("dataset")
        if dataset:
            eval_config = self.options.get("evalConfig") or {}
            if eval_config.get("useBackend") is not False:
                dataset.push(base_url=eval_config.get("baseUrl"), project_id=eval_config.get("projectId"))
            return dataset.pull(local=eval_config.get("useBackend") is False, base_url=eval_config.get("baseUrl"))
        return self.options.get("goldens") or []

    def score_prompt(self, candidate_id: str, prompt: Any, goldens: List[Dict[str, Any]]) -> Dict[str, Any]:
        async_config = self.options.get("asyncConfig") or {}

        def call_model(golden: Dict[str, Any], index: int) -> Dict[str, Any]:
            throttle_ms = async_config.get("throttleMs")
            if throttle_ms:
                time.sleep(throttle_ms / 1000)
            actual_output = self.options["modelCallback"](prompt, golden)
            return {"golden": golden, "index": index, "actualOutput": actual_output}

        outputs = _map_with_concurrency(goldens, async_config.get("maxConcurrent") or 1, call_model)

        local_scores = [
            {
                "golden": output["golden"],
                "index": output["index"],
                "actualOutput": output["actualOutput"],
                "metrics": self._score_local_metrics(output["golden"], output["actualOutput"]),
            }
            for output in outputs
        ]

        backend_scores = self._score_backend_metrics(goldens, outputs)

        scores = []
        for index, local in enumerate(local_scores):
            backend = backend_scores[index] if index < len(backend_scores) else []
            metrics = [*backend, *local["metrics"]]
            scores_by_metric = {m["name"]: _clamp_score(m["score"]) for m in metrics}
            aggregate = mean_of_all(list(scores_by_metric.values())) if scores_by_metric else 0

            scores.append({
                "goldenId": local["golden"]["id"],
                "goldenIndex": local["index"],
                "input": local["golden"]["input"],
                "expectedOutput": local["golden"].get("groundTruth"),
                "actualOutput": local["actualOutput"],
                "scoresByMetric": scores_by_metric,
                "aggregate": aggregate,
                "metrics": metrics,
            })

        return {
            "candidateId": candidate_id,
            "scores": scores,
            "aggregate": mean_of_all([s["aggregate"] for s in scores]),
        }

    def score_pareto(self, configuration: Dict[str, Any], d_pareto: List[Dict[str, Any]]) -> List[float]:
        prompt = _pick_prompt(configuration)
        result = self.score_prompt(configuration["id"], prompt, d_pareto)
        return [s["aggregate"] for s in result["scores"]]

    def score_minibatch(self, configuration: Dict[str, Any], minibatch: List[Dict[str, Any]]) -> float:
        if not minibatch:
            return 0
        prompt = _pick_prompt(configuration)
        result = self.score_prompt(configuration["id"], prompt, minibatch)
        return result["aggregate"]

    def get_minibatch_feedback(self, configuration: Dict[str, Any], _module: str, minibatch: List[Dict[str, Any]]) -> Dict[str, Any]:
        prompt = _pick_prompt(configuration)
        result = self.score_prompt(configuration["id"], prompt, minibatch)

        blocks = []
        for score in result["scores"]:
            metric_lines = []
            for m in score["metrics"]:
                suffix = " (fail)" if m.get("passed") is False else (" (pass)" if m.get("passed") else "")
                detail = f" — {m['detail']}" if m.get("detail") else ""
                metric_lines.append(f"- {m['name']}: {m['score']:.3f}{suffix}{detail}")
            blocks.append("\n".join([
                f"Input: {score['input']}",
                f"Expected: {score.get('expectedOutput') or ''}",
                f"Actual: {score['actualOutput']}",
                f"Aggregate: {score['aggregate']:.3f}",
                "\n".join(metric_lines) or "- (no metrics)",
            ]))

        evaluation_results = "\n\n---\n\n".join(blocks)

        if not self.optimizer_model:
            failures = "; ".join(f'Weak on "{s["input"]}" (score={s["aggregate"]:.3f})' for s in result["scores"] if s["aggregate"] < 0.999)
            successes = "; ".join(f'Strong on "{s["input"]}"' for s in result["scores"] if s["aggregate"] >= 0.999)
            return {
                "failures": failures or "No clear failures.",
                "successes": successes or "No clear successes.",
                "analysis": failures or "Improve clarity and keep template variables like {{input}} unchanged.",
                "results": blocks,
            }

        diagnosis_raw = self.optimizer_model.generate("\n".join([
            "Diagnose this prompt's evaluation results.",
            "Return JSON only with keys: failures, successes, analysis (all strings).",
            "",
            "Current prompt:",
            prompt.to_text(),
            "",
            "Evaluation results:",
            evaluation_results,
        ]))

        parsed = _parse_diagnosis_json(diagnosis_raw)
        return {"failures": parsed["failures"], "successes": parsed["successes"], "analysis": parsed["analysis"], "results": blocks}

    def generate(self, prompt: Any, golden: Dict[str, Any]) -> str:
        return self.options["modelCallback"](prompt, golden)

    def all_metrics_passed(self, prompt: Any, golden: Dict[str, Any]) -> bool:
        result = self.score_prompt("bootstrap", prompt, [golden])
        row = result["scores"][0] if result["scores"] else None
        if not row or not row["metrics"]:
            return row["aggregate"] >= 0.8 if row else False
        return all(m.get("passed") is not False and m["score"] >= 0.8 for m in row["metrics"])

    def aggregate(self, scores: List[Dict[str, Any]]) -> float:
        return mean_of_all([s["aggregate"] for s in scores])

    def _score_local_metrics(self, golden: Dict[str, Any], actual_output: str) -> List[Dict[str, Any]]:
        custom_metrics = [*(golden.get("customMetrics") or []), *(self.options.get("customMetrics") or [])]
        custom_results = []
        for metric in custom_metrics:
            try:
                raw = metric["fn"](actual_output, golden["groundTruth"])
                score = _clamp_score(raw if isinstance(raw, (int, float)) and not isinstance(raw, bool) else raw.get("score"))
                entry = {"name": metric["name"], "category": "custom", "score": score, "passed": score >= 0.8}
                if not (isinstance(raw, (int, float)) and not isinstance(raw, bool)) and raw.get("detail"):
                    entry["detail"] = raw["detail"]
                custom_results.append(entry)
            except Exception as exc:  # noqa: BLE001
                custom_results.append({"name": metric["name"], "category": "custom", "score": 0, "passed": False, "detail": str(exc)})

        local_results = []
        for metric in self.options.get("localMetrics") or []:
            try:
                score = _clamp_score(metric["score"]({
                    "input": golden["input"], "expected": golden.get("groundTruth"), "actual": actual_output,
                }))
                local_results.append({"name": metric["name"], "category": "custom", "score": score, "passed": score >= 0.8})
            except Exception as exc:  # noqa: BLE001
                local_results.append({"name": metric["name"], "category": "custom", "score": 0, "passed": False, "detail": str(exc)})

        return [*custom_results, *local_results]

    def _score_backend_metrics(self, goldens: List[Dict[str, Any]], outputs: List[Dict[str, Any]]) -> List[List[Dict[str, Any]]]:
        metrics = self.options.get("builtInMetrics")
        if not metrics or not _has_built_in_metrics(metrics):
            return [[] for _ in outputs]
        eval_config = self.options.get("evalConfig") or {}
        if eval_config.get("useBackend") is False:
            return [[] for _ in outputs]

        prepared = self._prepare_backend_dataset(goldens)
        if not prepared.get("datasetId") or not prepared.get("exampleIds"):
            return [[] for _ in outputs]

        client = EvalClient(eval_config.get("baseUrl"))
        run_id = client.start_run({
            "datasetId": prepared["datasetId"],
            "agentVersion": eval_config.get("agentVersion") or f"prompt-optimizer-{_now_iso()}",
            "metrics": metrics,
        })

        inline_outputs = [
            {"exampleId": prepared["exampleIds"][i], "generatedOutput": output["actualOutput"], "customMetrics": []}
            for i, output in enumerate(outputs)
        ]

        result = client.execute_inline(run_id, inline_outputs)

        def normalize_metric(m: Dict[str, Any]) -> Dict[str, Any]:
            entry: Dict[str, Any] = {
                "name": m.get("name") or m.get("metric") or "(unknown)",
                "category": m.get("category"),
                "score": _clamp_score(m.get("score")),
                "passed": m.get("passed"),
            }
            for key in ("detail", "level", "component", "kind", "value", "unit", "labels"):
                if m.get(key) is not None:
                    entry[key] = m[key]
            return entry

        return [[normalize_metric(m) for m in (item.get("metrics") or [])] for item in (result.get("results") or [])]

    def _prepare_backend_dataset(self, goldens: List[Dict[str, Any]]) -> Dict[str, Any]:
        if self.prepared:
            return self.prepared

        eval_config = self.options.get("evalConfig") or {}
        dataset = self.options.get("dataset")
        dataset_name = eval_config.get("datasetName") or (dataset.name if dataset else None) or f"prompt-optimizer-{_now_iso()}"

        client = EvalClient(eval_config.get("baseUrl"))
        dataset_id = client.find_or_create_dataset(
            dataset_name,
            (dataset.description if dataset else None) or "Prompt optimizer dataset",
            eval_config.get("projectId"),
            dataset.source_type if dataset else None,
            dataset.source_metadata if dataset else None,
        )
        example_ids = client.upload_examples(dataset_id, [
            {
                "input": g["input"],
                "groundTruth": g["groundTruth"],
                "context": g.get("context"),
                "helpers": g.get("helpers"),
                "expectedTools": g.get("expectedTools"),
                "metadata": {"caseId": g["id"], **(g.get("metadata") or {})},
            }
            for g in goldens
        ])

        self.prepared = {"datasetId": dataset_id, "exampleIds": example_ids}
        return self.prepared
