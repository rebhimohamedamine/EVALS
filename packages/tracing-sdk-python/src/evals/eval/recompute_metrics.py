from __future__ import annotations

from typing import Any, Dict, List, Optional

from .client import EvalClient


def _load_ground_truth_by_example_id(client: EvalClient, dataset_id: str) -> Dict[str, str]:
    data = client.get_dataset(dataset_id)
    examples = data.get("examples") or []
    return {
        example.get("id"): example.get("groundTruth") or example.get("goldenOutput") or ""
        for example in examples
    }


def recompute_metrics(options: Dict[str, Any]) -> Dict[str, Any]:
    """Rescore a prior run's already-generated outputs against a new or changed
    metrics config, without re-invoking the agent. Starts a fresh run on the
    SAME dataset as the prior run and resubmits each case's stored
    `agentOutput` through `execute_inline`, where built-in metrics are
    computed server-side from the dataset's golden output — exactly like a
    normal run, just skipping agent execution."""

    base_url = options.get("baseUrl") or options.get("base_url") or "http://localhost:4097"
    run_id = options["runId"] if "runId" in options else options["run_id"]
    metrics = options.get("metrics") or {}
    custom_metrics: List[Dict[str, Any]] = list(options.get("customMetrics") or options.get("custom_metrics") or [])

    client = EvalClient(base_url)

    prior_run = client.get_run(run_id)
    prior_results = client.list_results(run_id)
    if len(prior_results) == 0:
        raise ValueError(f'[recompute_metrics] Run "{run_id}" has no stored results to rescore.')

    new_run_id = client.start_run({
        "datasetId": prior_run.get("datasetId"),
        "agentVersion": prior_run.get("agentVersion"),
        "metrics": metrics,
    })

    ground_truth_by_example_id: Dict[str, str] = (
        _load_ground_truth_by_example_id(client, prior_run.get("datasetId"))
        if custom_metrics
        else {}
    )

    outputs = []
    for result in prior_results:
        scored_metrics = []
        for cm in custom_metrics:
            ground_truth = ground_truth_by_example_id.get(result.get("exampleId"), "")
            try:
                raw = cm["fn"](result.get("agentOutput"), ground_truth)
                score_value = raw if isinstance(raw, (int, float)) else (raw.get("score") if isinstance(raw, dict) else 0) or 0
                score = max(0.0, min(1.0, float(score_value)))
                detail = None if isinstance(raw, (int, float)) else (raw.get("detail") if isinstance(raw, dict) else None)
                entry: Dict[str, Any] = {"name": cm.get("name"), "score": score, "passed": score >= 0.8}
                if detail:
                    entry["detail"] = detail
                scored_metrics.append(entry)
            except Exception:  # noqa: BLE001
                scored_metrics.append({
                    "name": cm.get("name"),
                    "score": 0,
                    "passed": False,
                    "detail": "metric fn threw",
                })

        outputs.append({
            "exampleId": result.get("exampleId"),
            "generatedOutput": result.get("agentOutput"),
            "metadata": result.get("metadata"),
            "customMetrics": scored_metrics,
        })

    client.execute_inline(new_run_id, outputs)

    return {
        "runId": new_run_id,
        "datasetId": prior_run.get("datasetId"),
        "total": len(outputs),
    }
