from __future__ import annotations

from typing import Any, Callable, Dict, List, Optional

from ...client import EvalClient
from ...runner import eval_suite
from .bird_loader import load_bird_examples
from .bird_scorer import bird_keyword_coverage
from .bird_task import BirdTask

BIRD_PASS_THRESHOLD = 0.8


def _average(scores: List[float]) -> Optional[float]:
    if not scores:
        return None
    return sum(scores) / len(scores)


class BirdBenchmark:
    def __init__(self, options: Optional[Dict[str, Any]] = None):
        options = options or {}
        self._options: Dict[str, Any] = {
            "variant": options.get("variant") or "bird-mini",
            "tasks": options.get("tasks") or [],
            "split": options.get("split"),
            "limit": options.get("limit"),
            "difficulty": options.get("difficulty") or [],
            "includeEvidence": options.get("includeEvidence", True),
        }
        self._results: List[Dict[str, Any]] = []
        self._run_id: Optional[str] = None
        self._meta: Optional[Dict[str, Any]] = None

    def evaluate(self, agent_or_factory: Callable[..., Any], options: Optional[Dict[str, Any]] = None) -> None:
        options = options or {}
        examples = load_bird_examples(self._options)
        examples_by_id = {example["id"]: example for example in examples}

        # Detect whether the caller passed a factory (arity-1 fn that returns a
        # fn) by calling it with a test dbId and checking the return type —
        # mirrors bird-benchmark.ts's own probing approach (including its
        # documented quirk: the probe call is a real invocation with a dbId,
        # not a question, the first time an example is resolved).
        is_factory_holder: Dict[str, Optional[bool]] = {"value": None}

        def resolve_agent(db_id: str) -> Callable[[str], Any]:
            if is_factory_holder["value"] is None:
                probe = agent_or_factory(db_id)
                is_factory_holder["value"] = callable(probe)
            if is_factory_holder["value"]:
                return agent_or_factory(db_id)
            return agent_or_factory

        cases = []
        for example in examples:
            cases.append({
                "id": example["id"],
                "input": (
                    f"[Evidence: {example['evidence']}]\n\n{example['question']}"
                    if self._options["includeEvidence"] and example.get("evidence")
                    else example["question"]
                ),
                "groundTruth": example["goldenSql"],
                "metadata": {
                    "benchmarkId": self._options["variant"],
                    "birdDbId": example["dbId"],
                    "birdDifficulty": example.get("difficulty"),
                    "birdQuestion": example["question"],
                    "birdGoldenSql": example["goldenSql"],
                },
                "agent": resolve_agent(example["dbId"]),
                "customMetrics": [
                    {"name": "bird_keyword_coverage", "fn": bird_keyword_coverage},
                ],
            })

        dataset_name = options.get("datasetName") or f"bird-{self._options.get('split') or 'mini_dev_sqlite'}"
        suite_result = eval_suite("BIRD Benchmark", {
            "datasetName": dataset_name,
            "baseUrl": options.get("baseUrl"),
            "projectId": options.get("projectId"),
            "agentVersion": options.get("agentVersion") or "1.0.0",
            "caseConcurrency": options.get("concurrency") or 1,
            "metrics": {"sql": ["sql_normalized_match", "sql_syntax_valid", "column_mapping_f1"]},
            "cases": cases,
        })

        self._run_id = suite_result.get("runId")
        self._results = [self._map_case_result(result, examples_by_id) for result in suite_result["results"]]
        self._meta = {
            "benchmarkId": self._options["variant"],
            "split": self._options.get("split") or "mini_dev_sqlite",
            "tasks": self._options["tasks"] if self._options["tasks"] else [task.value for task in BirdTask],
            "difficulty": self._options["difficulty"],
            "exampleCount": len(examples),
        }

        if suite_result.get("runId"):
            client = EvalClient(options.get("baseUrl") or "http://localhost:4097")
            client.patch_benchmark_meta(suite_result["runId"], self._meta)

    @property
    def results(self) -> List[Dict[str, Any]]:
        return self._results

    @property
    def run_id(self) -> Optional[str]:
        return self._run_id

    @property
    def overall_score(self) -> float:
        return _average([r["score"] for r in self._results]) or 0

    @property
    def task_scores(self) -> Dict[str, float]:
        grouped: Dict[str, List[float]] = {}
        for result in self._results:
            grouped.setdefault(result["dbId"], []).append(result["score"])
        return {db_id: (_average(scores) or 0) for db_id, scores in grouped.items()}

    @property
    def difficulty_breakdown(self) -> Dict[str, Optional[float]]:
        grouped: Dict[str, List[float]] = {}
        for result in self._results:
            if not result.get("difficulty"):
                continue
            grouped.setdefault(result["difficulty"], []).append(result["score"])
        return {
            "simple": _average(grouped.get("simple") or []),
            "moderate": _average(grouped.get("moderate") or []),
            "challenging": _average(grouped.get("challenging") or []),
        }

    @property
    def benchmark_meta(self) -> Optional[Dict[str, Any]]:
        return self._meta

    def _map_case_result(self, result: Dict[str, Any], examples_by_id: Dict[str, Dict[str, Any]]) -> Dict[str, Any]:
        example = examples_by_id.get(result["id"])
        if not example:
            raise RuntimeError(f"[BirdBenchmark] Missing example metadata for result \"{result['id']}\".")

        case_result: Dict[str, Any] = {
            "id": result["id"],
            "dbId": example["dbId"],
            "difficulty": example.get("difficulty"),
            "question": example["question"],
            "goldenSql": example["goldenSql"],
            "generatedOutput": result.get("generatedOutput"),
            "score": result.get("score"),
            "passed": (result.get("score") or 0) >= BIRD_PASS_THRESHOLD,
            "metrics": [
                {
                    "name": metric.get("name"),
                    "score": metric.get("score"),
                    "passed": metric.get("passed"),
                    **({"detail": metric["detail"]} if metric.get("detail") else {}),
                }
                for metric in result.get("metrics") or []
            ],
            "durationMs": result.get("durationMs") or 0,
        }
        if result.get("error"):
            case_result["error"] = result["error"]
        return case_result
