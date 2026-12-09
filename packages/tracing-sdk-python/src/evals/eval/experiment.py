from __future__ import annotations

import json
import os
import re
import sys
import threading
import time
from typing import Any, Dict, List, Optional
from urllib import error as urlerror
from urllib import parse as urlparse
from urllib import request as urlrequest

_LOWER_IS_BETTER = {
    "total_tokens",
    "totalTokens",
    "prompt_tokens",
    "promptTokens",
    "completion_tokens",
    "completionTokens",
    "latency_ms",
    "latencyMs",
    "avg_latency_ms",
    "latencyMsAvg",
    "cost_usd",
    "costUsd",
    "cost",
}

_DEFAULT_GUARDRAILS = {"avg_score": 0.01, "success_rate": 0.02}


def _title_from_id(id_value: str) -> str:
    collapsed = re.sub(r"[_-]+", " ", id_value)
    collapsed = re.sub(r"\s+", " ", collapsed).strip()
    return re.sub(r"\b\w", lambda m: m.group(0).upper(), collapsed)


def _metric_direction(metric: str) -> str:
    return "lower_is_better" if metric in _LOWER_IS_BETTER else "higher_is_better"


def _normalize_endpoint(variant_id: str, endpoint: Any) -> Dict[str, Any]:
    default_label = "Before" if variant_id == "before" else "After"
    if isinstance(endpoint, str):
        return {"id": variant_id, "label": default_label, "ref": endpoint}
    return {
        "id": variant_id,
        "label": endpoint.get("label") if endpoint.get("label") is not None else default_label,
        "ref": endpoint["ref"],
    }


def _normalize_guardrails(input_value: Any) -> List[Dict[str, Any]]:
    if input_value is None:
        return [
            {"metric": metric, "direction": _metric_direction(metric), "maxRegression": max_regression}
            for metric, max_regression in _DEFAULT_GUARDRAILS.items()
        ]

    if isinstance(input_value, list):
        return [
            {
                "metric": metric,
                "direction": _metric_direction(metric),
                "maxRegression": _DEFAULT_GUARDRAILS.get(metric, 0),
            }
            for metric in input_value
        ]

    def first_defined(config: Dict[str, Any], *keys: str) -> Any:
        for key in keys:
            if config.get(key) is not None:
                return config[key]
        return 0

    result = []
    for metric, config in input_value.items():
        direction = _metric_direction(metric)
        if direction == "lower_is_better":
            max_regression = first_defined(config, "maxIncrease", "maxIncreasePct", "maxDrop")
        else:
            max_regression = first_defined(config, "maxDrop", "maxIncrease")
        result.append({"metric": metric, "direction": direction, "maxRegression": max_regression})
    return result


def define_suite_registry(registry: Dict[str, Any]) -> Dict[str, Any]:
    """Identity passthrough — a typing/documentation aid mirroring TS's
    defineSuiteRegistry, which exists so tooling can declare a named map of
    suites without an explicit type annotation."""
    return registry


def _is_direct_experiment_run() -> bool:
    if os.environ.get("RESULT_PATH") or os.environ.get("EXPERIMENT_PROBE_ONLY"):
        return False
    entrypoint = sys.argv[0] if sys.argv else ""
    return bool(re.search(r"\.experiment\.py$", entrypoint, re.IGNORECASE))


def _auth_headers() -> Dict[str, str]:
    api_key = (os.environ.get("EVAL_API_KEY") or "").strip()
    if not api_key:
        raise RuntimeError("Missing EVAL_API_KEY: mint one in Settings -> API keys and set it in your environment.")
    return {"Authorization": f"Bearer {api_key}"}


def _http_request(url: str, *, method: str = "GET", body: Optional[bytes] = None, headers: Optional[Dict[str, str]] = None) -> tuple:
    req = urlrequest.Request(url, data=body, method=method, headers={**_auth_headers(), **(headers or {})})
    try:
        with urlrequest.urlopen(req) as response:  # noqa: S310
            return True, response.status, response.read().decode("utf-8")
    except urlerror.HTTPError as exc:
        return False, exc.code, exc.read().decode("utf-8")


def _start_experiment_run(definition: Dict[str, Any]) -> None:
    base_url = os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"
    repository_id = os.environ.get("EXPERIMENT_REPOSITORY_ID") or "qwery-core"
    model = os.environ.get("EVAL_MODEL") or "ollama-cloud/minimax-m2.5"
    root = base_url.rstrip("/")
    before, after = definition["variants"]

    url = f"{root}/repositories/{urlparse.quote(repository_id)}/experiments/{urlparse.quote(definition['id'])}/runs"
    body = json.dumps({
        "model": model,
        "before": before["ref"],
        "after": after["ref"],
        "keepWorktrees": os.environ.get("EXPERIMENT_KEEP_WORKTREES") == "1",
    }).encode("utf-8")

    ok, status, text = _http_request(url, method="POST", body=body, headers={"Content-Type": "application/json"})
    if not ok:
        raise RuntimeError(f"Failed to start experiment {definition['id']} ({status}): {text}")

    created = json.loads(text)
    run_id = (created.get("run") or {}).get("id")
    if not run_id:
        print(text)
        return

    print(f"Experiment {definition['id']} started: {run_id}")
    print(f"before={before['ref']}")
    print(f"after={after['ref']}")
    _print_experiment_run(_wait_for_experiment_run(root, run_id))


def _wait_for_experiment_run(base_url: str, run_id: str) -> Dict[str, Any]:
    timeout_seconds = float(os.environ.get("EXPERIMENT_WAIT_TIMEOUT_MS") or 60 * 60 * 1000) / 1000
    interval_seconds = float(os.environ.get("EXPERIMENT_POLL_INTERVAL_MS") or 10000) / 1000
    started = time.monotonic()
    last_status = ""

    while time.monotonic() - started < timeout_seconds:
        url = f"{base_url}/repositories/experiment-runs/{urlparse.quote(run_id)}"
        ok, status, text = _http_request(url)
        if not ok:
            raise RuntimeError(f"Failed to poll experiment {run_id} ({status}): {text}")

        payload = json.loads(text)
        run = payload.get("run")
        if not run:
            raise RuntimeError(f"Experiment poll response is missing run: {text}")

        variants = run.get("variants")
        variants_str = (
            ", ".join(f"{v.get('variantId')}={v.get('status')}" for v in variants)
            if isinstance(variants, list)
            else ""
        )
        status_line = f"{run.get('status')} [{variants_str}]"
        if status_line != last_status:
            print(status_line)
            last_status = status_line

        if str(run.get("status")) in ("completed", "failed", "cancelled"):
            return run

        time.sleep(interval_seconds)

    raise RuntimeError(f"Timed out waiting for experiment {run_id}")


def _print_experiment_run(run: Dict[str, Any]) -> None:
    if run.get("status") != "completed":
        print(json.dumps({
            "id": run.get("id"),
            "status": run.get("status"),
            "errorMessage": run.get("errorMessage"),
            "variants": run.get("variants"),
        }, indent=2))
        return

    comparison = run.get("comparison") or {}
    print(json.dumps({
        "id": run.get("id"),
        "status": run.get("status"),
        "datasetName": run.get("datasetName"),
        "conclusion": (comparison.get("diagnostics") or {}).get("conclusion"),
        "valid": (comparison.get("diagnostics") or {}).get("valid"),
        "summary": comparison.get("summary"),
        "operational": comparison.get("operational"),
        "diagnostics": comparison.get("diagnostics"),
    }, indent=2))


def _git_compare(input_value: Dict[str, Any]) -> Dict[str, Any]:
    dataset_input = input_value.get("dataset")
    if isinstance(dataset_input, str):
        dataset_definition: Optional[Dict[str, Any]] = {"name": dataset_input, "snapshot": True}
    elif isinstance(dataset_input, dict):
        dataset_definition = dataset_input
    elif input_value.get("suite"):
        dataset_definition = {"name": input_value["suite"], "snapshot": True}
    else:
        dataset_definition = None

    dataset_name = dataset_definition.get("name") if dataset_definition else None
    if not dataset_name:
        raise ValueError("experiment.gitCompare requires dataset")

    variants_input = input_value.get("variants") or {}
    baseline = variants_input.get("baseline") if variants_input.get("baseline") is not None else input_value.get("before")
    candidate = variants_input.get("candidate") if variants_input.get("candidate") is not None else input_value.get("after")
    if not baseline or not candidate:
        raise ValueError("experiment.gitCompare requires variants.baseline/candidate or before/after")

    metric_config = input_value.get("metricConfig")
    if metric_config is None and input_value.get("optimize"):
        optimize_metric = input_value["optimize"]
        metric_config = {
            "primary": optimize_metric,
            "optimize": "lower" if _metric_direction(optimize_metric) == "lower_is_better" else "higher",
            "secondary": [m for m in (input_value.get("metrics") or []) if m != optimize_metric],
        }
    if metric_config is None:
        raise ValueError("experiment.gitCompare requires metrics.primary or optimize")

    runtime = input_value.get("runtime")
    if runtime is None and input_value.get("server"):
        runtime = {"isolation": "process", "server": input_value["server"]}
        if input_value.get("prepare"):
            runtime["prepare"] = input_value["prepare"]

    adapter = input_value.get("adapter")
    if adapter is None and input_value.get("eval"):
        adapter = {"id": "legacy-command", **input_value["eval"]}

    guardrails_input = input_value.get("guardrails")
    execution_input = input_value.get("execution") or {}
    snapshot_value = dataset_definition.get("snapshot")

    definition: Dict[str, Any] = {
        "id": input_value["id"],
        "name": input_value.get("name") or _title_from_id(input_value["id"]),
        "type": "git_compare",
        "datasetId": input_value.get("datasetId") if input_value.get("datasetId") is not None else dataset_name,
        "datasetName": dataset_name,
        "dataset": {
            "name": dataset_name,
            "snapshot": snapshot_value if snapshot_value is not None else True,
        },
        "baselineVariantId": "before",
        "variants": [_normalize_endpoint("before", baseline), _normalize_endpoint("after", candidate)],
        "primaryMetric": {
            "name": metric_config["primary"],
            "direction": _metric_direction(metric_config["primary"]),
        },
        "metrics": (
            input_value["metrics"]
            if input_value.get("metrics") is not None
            else [metric_config["primary"], *(metric_config.get("secondary") or [])]
        ),
        "guardrails": _normalize_guardrails(guardrails_input),
        "execution": {
            "repetitions": max(1, (execution_input.get("repetitions") if execution_input.get("repetitions") is not None else 1)),
            "caseConcurrency": max(1, (execution_input.get("caseConcurrency") if execution_input.get("caseConcurrency") is not None else 1)),
        },
        "metricConfig": metric_config,
        "slices": input_value["slices"] if input_value.get("slices") is not None else [],
    }

    if input_value.get("repositoryId"):
        definition["repositoryId"] = input_value["repositoryId"]
    if input_value.get("model"):
        definition["model"] = input_value["model"]
    if input_value.get("suite"):
        definition["suiteId"] = input_value["suite"]
    if guardrails_input is not None and not isinstance(guardrails_input, list):
        definition["guardrailConfig"] = guardrails_input
    if input_value.get("prepare") is not None:
        definition["prepare"] = input_value["prepare"]
    if input_value.get("server") is not None:
        definition["server"] = input_value["server"]
    if input_value.get("eval") is not None:
        definition["eval"] = input_value["eval"]
    if runtime is not None:
        definition["runtime"] = runtime
    if adapter is not None:
        definition["adapter"] = adapter

    if _is_direct_experiment_run():
        def _run() -> None:
            try:
                _start_experiment_run(definition)
            except Exception as exc:  # noqa: BLE001
                print(str(exc), file=sys.stderr)

        threading.Thread(target=_run, daemon=True).start()

    return definition


class _Experiment:
    """Mirrors TS's `experiment` object (`experiment.gitCompare(...)`)."""

    @staticmethod
    def git_compare(input_value: Dict[str, Any]) -> Dict[str, Any]:
        return _git_compare(input_value)

    gitCompare = git_compare


experiment = _Experiment()
