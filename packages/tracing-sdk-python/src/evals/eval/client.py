from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime, timezone
import json
import os
from typing import Any, Dict, Iterable, List, Optional
from urllib import error as urlerror
from urllib import parse, request

FreeformMetadata = Dict[str, Any]

DATASET_VERSION_KEY = "__datasetVersion"
DATASET_VERSION_ID_KEY = "__datasetVersionId"
DATASET_VERSION_LABEL_KEY = "__datasetVersionLabel"
DATASET_ROW_OUTPUT_KEY = "__datasetRowOutput"


class EvalClientError(RuntimeError):
    def __init__(self, status_code: int, message: str, url: str, details: Any = None):
        super().__init__(f"[EvalClient] {status_code} {url}: {message}")
        self.status_code = status_code
        self.url = url
        self.details = details


@dataclass(frozen=True)
class DatasetVersion:
    id: str
    dataset_id: str
    version: int
    label: Optional[str]
    row_count: int
    metadata: FreeformMetadata
    created_at: str

    def to_dict(self) -> Dict[str, Any]:
        return {
            "id": self.id,
            "datasetId": self.dataset_id,
            "version": self.version,
            "label": self.label,
            "rowCount": self.row_count,
            "metadata": self.metadata,
            "createdAt": self.created_at,
        }


def resolve_eval_api_key(explicit: Optional[str] = None) -> str:
    for value in (
        explicit,
        os.environ.get("EVAL_API_KEY"),
        os.environ.get("DASHBOARD_API_KEY"),
        os.environ.get("QWERY_TRACING_API_KEY"),
        os.environ.get("TRACING_API_KEY"),
    ):
        if value and value.strip():
            return value.strip()
    return "local-dev"


def resolve_eval_project_id(explicit: Optional[str] = None) -> str:
    project_id = (explicit or "").strip() or (os.environ.get("EVAL_PROJECT_ID") or "").strip()
    if not project_id:
        raise ValueError(
            "[EvalClient] Missing EVAL_PROJECT_ID — set your project slug (e.g. qwery-core)."
        )
    return project_id


def resolve_eval_base_url(base_url: Optional[str] = None) -> str:
    return base_url or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"


def resolve_eval_timeout_seconds(timeout_seconds: Optional[float] = None) -> float:
    if timeout_seconds is not None:
        return timeout_seconds
    value = os.environ.get("EVAL_TIMEOUT_SECONDS")
    if value:
        try:
            return float(value)
        except ValueError:
            pass
    return 30.0


def _utc_iso() -> str:
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _query(params: Dict[str, Optional[str]]) -> str:
    clean = {key: value for key, value in params.items() if value}
    return f"?{parse.urlencode(clean)}" if clean else ""


def _metadata(value: Any) -> FreeformMetadata:
    return value if isinstance(value, dict) else {}


def _ground_truth(row: Dict[str, Any], owner: str = "EvalClient") -> str:
    value = str(row.get("groundTruth") or "").strip()
    if not value:
        raise ValueError(f"[{owner}] Missing groundTruth for dataset row")
    return value


def _read_row_version(row: Dict[str, Any]) -> int:
    version_id = row.get("versionId")
    if isinstance(version_id, str) and ":v" in version_id:
        suffix = version_id.rsplit(":v", 1)[-1]
        if suffix.isdigit() and int(suffix) > 0:
            return int(suffix)
    value = _metadata(row.get("metadata")).get(DATASET_VERSION_KEY)
    try:
        parsed = int(value)
        return parsed if parsed > 0 else 1
    except (TypeError, ValueError):
        return 1


def _read_row_version_id(row: Dict[str, Any], dataset_id: str) -> str:
    value = row.get("versionId")
    if isinstance(value, str) and value:
        return value
    meta_value = _metadata(row.get("metadata")).get(DATASET_VERSION_ID_KEY)
    if isinstance(meta_value, str) and meta_value:
        return meta_value
    return f"{dataset_id}:v{_read_row_version(row)}"


def _read_row_version_label(row: Dict[str, Any]) -> Optional[str]:
    value = _metadata(row.get("metadata")).get(DATASET_VERSION_LABEL_KEY)
    return value if isinstance(value, str) and value else None


def _make_version(dataset_id: str, version: int, rows: List[Dict[str, Any]]) -> DatasetVersion:
    first = rows[0] if rows else None
    return DatasetVersion(
        id=_read_row_version_id(first, dataset_id) if first else f"{dataset_id}:v{version}",
        dataset_id=dataset_id,
        version=version,
        label=_read_row_version_label(first) if first else None,
        row_count=len(rows),
        metadata={},
        created_at=str(first.get("createdAt")) if first and first.get("createdAt") else _utc_iso(),
    )


def _normalize_metrics(metrics: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    metrics = metrics or {}
    return {
        "sql": metrics.get("sql") or [],
        "chart": metrics.get("chart") or [],
        "tool": metrics.get("tool") or [],
        "overall": metrics.get("overall") or [],
        "span": metrics.get("span") or [],
        "trace": metrics.get("trace") or [],
        "session": metrics.get("session") or [],
    }


class EvalClient:
    """Thin HTTP wrapper over the evals REST API."""

    def __init__(
        self,
        base_url: Optional[str] = None,
        api_key: Optional[str] = None,
        timeout_seconds: Optional[float] = None,
    ):
        self.base_url = resolve_eval_base_url(base_url).rstrip("/")
        self.api_key = resolve_eval_api_key(api_key)
        self.timeout_seconds = resolve_eval_timeout_seconds(timeout_seconds)

    def find_or_create_dataset(
        self,
        name: str,
        description: str = "",
        project_id: Optional[str] = None,
        source_type: Optional[str] = None,
        source_metadata: Optional[FreeformMetadata] = None,
    ) -> str:
        datasets = self.list_datasets(project_id)
        for dataset in datasets:
            if dataset.get("name") == name:
                if source_metadata:
                    try:
                        self._patch(f"/evaluation/datasets/{dataset['id']}/source-metadata", {
                            "sourceMetadata": source_metadata,
                        })
                    except EvalClientError:
                        pass
                return str(dataset["id"])

        body: Dict[str, Any] = {"name": name, "description": description}
        if project_id:
            body["projectId"] = project_id
        if source_type:
            body["sourceType"] = source_type
        if source_metadata:
            body["sourceMetadata"] = source_metadata
        return str(self._post("/evaluation/datasets", body)["id"])

    def create_dataset(self, params: Dict[str, Any]) -> Dict[str, Any]:
        dataset_id = self.find_or_create_dataset(
            str(params["name"]),
            str(params.get("description") or ""),
            params.get("projectId") or params.get("project_id"),
            params.get("sourceType") or params.get("source_type") or "manual",
            params.get("sourceMetadata") or params.get("source_metadata"),
        )
        dataset = self.get_dataset({"id": dataset_id})
        rows = params.get("rows") or []
        if rows:
            self.add_rows_to_dataset({
                "datasetId": dataset_id,
                "rows": rows,
                "versionLabel": params.get("versionLabel") or params.get("version_label") or "v1",
                "versionMetadata": params.get("versionMetadata") or params.get("version_metadata"),
            })
        return dataset

    def list_datasets(self, project_id: Optional[str] = None) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/datasets{_query({'projectId': project_id})}")
        return list(data.get("datasets") or [])

    def get_dataset(self, value: Any) -> Dict[str, Any]:
        if isinstance(value, str):
            return self._get(f"/evaluation/datasets/{value}")
        if value.get("id"):
            data = self._get(f"/evaluation/datasets/{value['id']}")
            return data.get("dataset", data)

        name = value.get("name")
        for dataset in self.list_datasets(value.get("projectId") or value.get("project_id")):
            if dataset.get("name") == name:
                return dataset
        raise EvalClientError(404, f'Dataset "{name}" was not found', f"{self.base_url}/evaluation/datasets")

    def get_dataset_with_examples(self, dataset_id: str) -> Dict[str, Any]:
        return self._get(f"/evaluation/datasets/{dataset_id}")

    def upload_examples(self, dataset_id: str, examples: Iterable[Dict[str, Any]]) -> List[str]:
        normalized = []
        for example in examples:
            ground_truth = _ground_truth(example)
            payload: Dict[str, Any] = {
                "input": example.get("input"),
                "groundTruth": ground_truth,
                "goldenOutput": ground_truth,
            }
            # The server schema declares these optional (undefined is fine) but not
            # nullable, so explicit JSON nulls fail validation — only include a key
            # when the caller actually supplied a value.
            for key, value in (
                ("versionId", example.get("versionId")),
                ("output", example.get("output")),
                ("context", example.get("context")),
                ("helpers", example.get("helpers")),
                ("expectedTools", example.get("expectedTools")),
                ("metadata", example.get("metadata")),
            ):
                if value is not None:
                    payload[key] = value
            normalized.append(payload)
        data = self._post(f"/evaluation/datasets/{dataset_id}/examples", {"examples": normalized})
        return [str(row.get("id")) for row in data.get("examples", [])]

    def get_dataset_content(self, params: Dict[str, Any]) -> Dict[str, Any]:
        dataset_id = str(params["datasetId"] if "datasetId" in params else params["dataset_id"])
        data = self.get_dataset_with_examples(dataset_id)
        examples = list(data.get("examples") or [])
        versions = self.versions_from_examples(dataset_id, examples)
        selected = self._select_version(versions, params) or _make_version(dataset_id, 1, [])
        rows = [
            self._to_single_turn_dataset_row(example, dataset_id)
            for example in examples
            if _read_row_version_id(example, dataset_id) == selected.id
        ]
        return {"dataset": data.get("dataset"), "version": selected.to_dict(), "rows": rows}

    def list_dataset_versions(self, dataset_id: str) -> List[Dict[str, Any]]:
        data = self.get_dataset_with_examples(dataset_id)
        return [version.to_dict() for version in self.versions_from_examples(dataset_id, data.get("examples") or [])]

    def add_rows_to_dataset(self, params: Dict[str, Any]) -> Dict[str, Any]:
        dataset_id = str(params["datasetId"] if "datasetId" in params else params["dataset_id"])
        rows = list(params.get("rows") or [])
        versions = self.versions_from_examples(dataset_id, self.get_dataset_with_examples(dataset_id).get("examples") or [])
        next_version = (versions[-1].version if versions else 0) + 1
        version = DatasetVersion(
            id=f"{dataset_id}:v{next_version}",
            dataset_id=dataset_id,
            version=next_version,
            label=params.get("versionLabel") or params.get("version_label"),
            row_count=len(rows),
            metadata=params.get("versionMetadata") or params.get("version_metadata") or {},
            created_at=_utc_iso(),
        )
        self.upload_examples(dataset_id, self._normalize_dataset_rows(rows, version))
        return version.to_dict()

    def start_run(self, params: Dict[str, Any]) -> str:
        body: Dict[str, Any] = {
            "datasetId": params["datasetId"] if "datasetId" in params else params["dataset_id"],
            "agentVersion": params.get("agentVersion") or params.get("agent_version"),
            "agentUrl": params.get("agentUrl") or params.get("agent_url") or "inline://",
            "metrics": _normalize_metrics(params.get("metrics")),
        }
        self._apply_run_extras(body, params)
        run = self._post("/evaluation/runs", body)
        return str(run["id"])

    def start_benchmark_run(self, params: Dict[str, Any]) -> str:
        body: Dict[str, Any] = {
            "datasetId": params["datasetId"] if "datasetId" in params else params["dataset_id"],
            "agentVersion": params.get("agentVersion") or params.get("agent_version"),
            "agentUrl": params.get("agentUrl") or params.get("agent_url") or "inline://",
            "metrics": _normalize_metrics(params.get("metrics")),
            "benchmarkMeta": params.get("benchmarkMeta") or params.get("benchmark_meta"),
        }
        self._apply_run_extras(body, params)
        run = self._post("/evaluation/benchmarks/runs", body)
        return str(run["id"])

    @staticmethod
    def _apply_run_extras(body: Dict[str, Any], params: Dict[str, Any]) -> None:
        profile_id = params.get("profileId") or params.get("profile_id")
        if profile_id:
            body["profileId"] = profile_id
        metric_packs = params.get("metricPacks") or params.get("metric_packs")
        if metric_packs:
            body["metricPacks"] = metric_packs
        source_command = params.get("sourceCommand") or params.get("source_command")
        if source_command:
            body["sourceCommand"] = source_command

    def get_run(self, run_id: str) -> Dict[str, Any]:
        return self._get(f"/evaluation/runs/{run_id}")

    def list_results(self, run_id: str) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/runs/{run_id}/results")
        return list(data.get("results") or [])

    def list_runs_for_dataset(self, dataset_id: str) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/runs{_query({'datasetId': dataset_id})}")
        return list(data.get("runs") or [])

    def list_connectors(self, project_id: Optional[str] = None) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/connectors{_query({'projectId': project_id})}")
        return list(data.get("connectors") or [])

    def get_connector_by_name(self, name: str, project_id: Optional[str] = None) -> Dict[str, Any]:
        for connector in self.list_connectors(project_id):
            if connector.get("name") == name:
                return connector
        raise EvalClientError(404, f'Connector "{name}" was not found', f"{self.base_url}/evaluation/connectors")

    def execute_inline(self, run_id: str, outputs: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
        normalized = []
        for output in outputs:
            generated = output.get("generatedOutput", output.get("generated_output"))
            payload: Dict[str, Any] = {
                "exampleId": output.get("exampleId") or output.get("example_id"),
                "generatedOutput": generated,
                "agentOutput": generated,
                "customMetrics": output.get("customMetrics") or output.get("custom_metrics") or [],
            }
            # Same nullability gap as upload_examples: these are optional-but-not-
            # nullable server-side, so only send a key when there's a real value.
            for key, value in (
                ("actualTools", output.get("actualTools") or output.get("actual_tools")),
                ("metadata", output.get("metadata")),
                ("durationMs", output.get("durationMs") or output.get("duration_ms")),
                ("tokenUsage", output.get("tokenUsage") or output.get("token_usage")),
                ("costUsd", output.get("costUsd") or output.get("cost_usd")),
                ("sqlExecutionTimeMs", output.get("sqlExecutionTimeMs") or output.get("sql_execution_time_ms")),
                ("trace", output.get("trace")),
                ("session", output.get("session")),
            ):
                if value is not None:
                    payload[key] = value
            normalized.append(payload)
        return self._post(f"/evaluation/runs/{run_id}/execute-inline", {"outputs": normalized})

    def patch_benchmark_meta(self, run_id: str, benchmark_meta: Dict[str, Any]) -> bool:
        try:
            self._patch(f"/evaluation/runs/{run_id}/benchmark-meta", {"benchmark_meta": benchmark_meta})
            return True
        except EvalClientError:
            return False

    def get_benchmark_meta(self, run_id: str) -> Any:
        return self._get(f"/evaluation/runs/{run_id}/benchmark-meta").get("benchmarkMeta")

    def list_benchmark_runs(self, **params: Optional[str]) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/benchmarks/runs{_query(params)}")
        return list(data.get("runs") or [])

    def find_or_create_conversation_dataset(
        self,
        name: str,
        description: str = "",
        project_id: Optional[str] = None,
        source_type: Optional[str] = None,
        source_metadata: Optional[FreeformMetadata] = None,
    ) -> str:
        for dataset in self.list_conversation_datasets(project_id):
            if dataset.get("name") == name:
                return str(dataset["id"])
        body: Dict[str, Any] = {"name": name, "description": description}
        if project_id:
            body["projectId"] = project_id
        if source_type:
            body["sourceType"] = source_type
        if source_metadata:
            body["sourceMetadata"] = source_metadata
        return str(self._post("/evaluation/conversations/datasets", body)["id"])

    def list_conversation_datasets(self, project_id: Optional[str] = None) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/conversations/datasets{_query({'projectId': project_id})}")
        return list(data.get("datasets") or [])

    def get_conversation_dataset(self, dataset_id: str) -> Dict[str, Any]:
        return self._get(f"/evaluation/conversations/datasets/{dataset_id}")

    def upload_conversation_examples(self, dataset_id: str, examples: Iterable[Dict[str, Any]]) -> List[str]:
        normalized = []
        for example in examples:
            turns = []
            for turn in example.get("turns") or []:
                input_value = str(turn.get("input") or "").strip()
                ground_truth = str(turn.get("groundTruth") or "").strip()
                if not input_value:
                    raise ValueError("[EvalClient] Conversation turn is missing input")
                if not ground_truth:
                    raise ValueError("[EvalClient] Conversation turn is missing groundTruth")
                item = {"input": input_value, "groundTruth": ground_truth, "output": turn.get("output")}
                if turn.get("metadata") is not None:
                    item["metadata"] = turn.get("metadata")
                turns.append(item)
            normalized.append({
                "versionId": example.get("versionId"),
                "turns": turns,
                "metadata": example.get("metadata"),
            })
        data = self._post(f"/evaluation/conversations/datasets/{dataset_id}/examples", {"examples": normalized})
        return [str(row.get("id")) for row in data.get("examples", [])]

    def list_conversation_dataset_versions(self, dataset_id: str) -> List[Dict[str, Any]]:
        data = self.get_conversation_dataset(dataset_id)
        return [version.to_dict() for version in self.versions_from_examples(dataset_id, data.get("examples") or [])]

    def add_conversation_rows_to_dataset(self, params: Dict[str, Any]) -> Dict[str, Any]:
        dataset_id = str(params["datasetId"] if "datasetId" in params else params["dataset_id"])
        rows = list(params.get("rows") or [])
        existing = self.get_conversation_dataset(dataset_id).get("examples") or []
        versions = self.versions_from_examples(dataset_id, existing)
        next_version = (versions[-1].version if versions else 0) + 1
        version = DatasetVersion(
            id=f"{dataset_id}:v{next_version}",
            dataset_id=dataset_id,
            version=next_version,
            label=params.get("versionLabel") or params.get("version_label"),
            row_count=len(rows),
            metadata=params.get("versionMetadata") or params.get("version_metadata") or {},
            created_at=_utc_iso(),
        )
        self.upload_conversation_examples(dataset_id, self._normalize_conversation_rows(rows, version))
        return version.to_dict()

    def start_conversation_run(self, params: Dict[str, Any]) -> str:
        run = self._post("/evaluation/conversations/runs", {
            "datasetId": params["datasetId"] if "datasetId" in params else params["dataset_id"],
            "agentVersion": params.get("agentVersion") or params.get("agent_version"),
            "perTurnMetrics": _normalize_metrics(params.get("perTurnMetrics") or params.get("per_turn_metrics")),
            "conversationMetrics": params.get("conversationMetrics") or params.get("conversation_metrics") or [],
            "sessionMetrics": params.get("sessionMetrics") or params.get("session_metrics") or [],
        })
        return str(run["id"])

    def list_conversation_runs_for_dataset(self, dataset_id: str) -> List[Dict[str, Any]]:
        data = self._get(f"/evaluation/conversations/runs{_query({'datasetId': dataset_id})}")
        return list(data.get("runs") or [])

    def execute_conversation_inline(self, run_id: str, outputs: Iterable[Dict[str, Any]]) -> Dict[str, Any]:
        normalized = []
        for output in outputs:
            turns = []
            for turn in output.get("turns") or []:
                generated_output = turn["generatedOutput"] if "generatedOutput" in turn else (
                    turn["generated_output"] if "generated_output" in turn else turn.get("agentResponse")
                )
                turns.append({
                    "agentResponse": generated_output,
                    "durationMs": turn.get("durationMs") or turn.get("duration_ms"),
                    "messages": turn.get("messages"),
                    "toolCalls": turn.get("toolCalls") or turn.get("tool_calls"),
                    "stateBefore": turn.get("stateBefore") or turn.get("state_before"),
                    "stateAfter": turn.get("stateAfter") or turn.get("state_after"),
                    "goalProgress": turn.get("goalProgress") or turn.get("goal_progress"),
                    "customMetrics": turn.get("customMetrics") or turn.get("custom_metrics") or [],
                    "trace": turn.get("trace"),
                })
            normalized.append({
                "exampleId": output.get("exampleId") or output.get("example_id"),
                "turns": turns,
                "session": output.get("session"),
                "stopReason": output.get("stopReason") or output.get("stop_reason"),
            })
        return self._post(f"/evaluation/conversations/runs/{run_id}/execute-inline", {"outputs": normalized})

    def compare_conversation_versions(self, dataset_name: str, version_a: str, version_b: str) -> Dict[str, Any]:
        return self._get(
            "/evaluation/conversations/runs/compare"
            f"{_query({'datasetName': dataset_name, 'versionA': version_a, 'versionB': version_b})}"
        )

    def list_red_team_scenarios(self) -> Dict[str, Any]:
        return self._get("/evaluation/red-team/scenarios")

    def execute_red_team_inline(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return self._post("/evaluation/red-team/run-inline", params)

    def list_red_team_runs(self, project_id: Optional[str] = None) -> Dict[str, Any]:
        return self._get(f"/evaluation/red-team/runs{_query({'projectId': project_id})}")

    def get_red_team_run(self, run_id: str) -> Dict[str, Any]:
        return self._get(f"/evaluation/red-team/runs/{parse.quote(run_id)}")

    def create_red_team_run(self, params: Dict[str, Any]) -> Dict[str, Any]:
        return self._post("/evaluation/red-team/runs", params)

    def start_red_team_scenario(self, run_id: str, scenario_id: str) -> None:
        self._post(
            f"/evaluation/red-team/runs/{parse.quote(run_id)}/scenarios/{parse.quote(scenario_id)}/start",
            {},
        )

    def append_red_team_turn(self, run_id: str, params: Dict[str, Any]) -> None:
        self._post(f"/evaluation/red-team/runs/{parse.quote(run_id)}/turns", params)

    def finalize_red_team_run(self, run_id: str, params: Dict[str, Any]) -> Dict[str, Any]:
        return self._post(f"/evaluation/red-team/runs/{parse.quote(run_id)}/finalize", params)

    def record_prompt_optimization(self, params: Dict[str, Any]) -> Dict[str, Any]:
        """Persists a prompt-optimizer OptimizationReport so it can be browsed in
        the dashboard. Opt-in — the optimizer itself never calls this."""
        return self._post("/evaluation/prompt-optimizations", params)

    def list_prompt_optimizations(self, project_id: Optional[str] = None) -> Dict[str, Any]:
        return self._get(f"/evaluation/prompt-optimizations{_query({'projectId': project_id})}")

    def get_prompt_optimization(self, optimization_id: str) -> Dict[str, Any]:
        return self._get(f"/evaluation/prompt-optimizations/{parse.quote(optimization_id)}")

    def versions_from_examples(self, dataset_id: str, examples: Iterable[Dict[str, Any]]) -> List[DatasetVersion]:
        groups: Dict[str, List[Dict[str, Any]]] = {}
        for example in examples:
            version_id = _read_row_version_id(example, dataset_id)
            groups.setdefault(version_id, []).append(example)
        if not groups:
            return [_make_version(dataset_id, 1, [])]
        ordered = sorted(groups.values(), key=lambda rows: str(rows[0].get("createdAt") or ""))
        return [_make_version(dataset_id, _read_row_version(rows[0]) if rows else index + 1, rows)
                for index, rows in enumerate(ordered)]

    def _select_version(self, versions: List[DatasetVersion], params: Dict[str, Any]) -> Optional[DatasetVersion]:
        version_id = params.get("versionId") or params.get("version_id")
        version_label = params.get("versionLabel") or params.get("version_label")
        version_number = params.get("version")
        for version in versions:
            if version_id and version.id == version_id:
                return version
            if version_label and version.label == version_label:
                return version
            if version_number and version.version == int(version_number):
                return version
        return versions[-1] if versions else None

    def _to_single_turn_dataset_row(self, row: Dict[str, Any], dataset_id: str) -> Dict[str, Any]:
        metadata = _metadata(row.get("metadata"))
        return {
            "id": row.get("id"),
            "datasetId": row.get("datasetId") or dataset_id,
            "versionId": _read_row_version_id(row, dataset_id),
            "input": row.get("input"),
            "output": row.get("output", metadata.get(DATASET_ROW_OUTPUT_KEY)),
            "groundTruth": row.get("groundTruth") or row.get("goldenOutput"),
            "metadata": metadata,
            "createdAt": row.get("createdAt"),
        }

    def _normalize_dataset_rows(self, rows: Iterable[Dict[str, Any]], version: DatasetVersion) -> List[Dict[str, Any]]:
        normalized = []
        for row in rows:
            metadata = dict(row.get("metadata") or {})
            metadata.update({
                DATASET_VERSION_KEY: version.version,
                DATASET_VERSION_ID_KEY: version.id,
            })
            if version.label:
                metadata[DATASET_VERSION_LABEL_KEY] = version.label
            if row.get("output") is not None:
                metadata[DATASET_ROW_OUTPUT_KEY] = row.get("output")
            normalized.append({
                "versionId": version.id,
                "input": row.get("input"),
                "output": row.get("output"),
                "groundTruth": _ground_truth(row),
                "metadata": metadata,
            })
        return normalized

    def _normalize_conversation_rows(self, rows: Iterable[Dict[str, Any]], version: DatasetVersion) -> List[Dict[str, Any]]:
        normalized = []
        for row in rows:
            metadata = dict(row.get("metadata") or {})
            metadata.update({
                DATASET_VERSION_KEY: version.version,
                DATASET_VERSION_ID_KEY: version.id,
            })
            if version.label:
                metadata[DATASET_VERSION_LABEL_KEY] = version.label
            normalized.append({
                "versionId": version.id,
                "turns": [
                    {
                        "input": turn.get("input"),
                        "groundTruth": turn.get("groundTruth"),
                        "output": turn.get("output"),
                        "metadata": turn.get("metadata"),
                    }
                    for turn in row.get("turns") or []
                ],
                "metadata": metadata,
            })
        return normalized

    def _headers(self) -> Dict[str, str]:
        return {
            "Authorization": f"Bearer {self.api_key}",
            "Content-Type": "application/json",
            "Accept": "application/json",
        }

    def _get(self, path: str) -> Dict[str, Any]:
        return self._request("GET", path)

    def _post(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("POST", path, body)

    def _patch(self, path: str, body: Dict[str, Any]) -> Dict[str, Any]:
        return self._request("PATCH", path, body)

    def _request(self, method: str, path: str, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
        url = f"{self.base_url}{path}"
        data = json.dumps(body, separators=(",", ":")).encode("utf-8") if body is not None else None
        req = request.Request(url, data=data, method=method, headers=self._headers())
        try:
            with request.urlopen(req, timeout=self.timeout_seconds) as response:  # noqa: S310 - user supplied URL
                raw = response.read().decode("utf-8")
                return json.loads(raw) if raw else {}
        except urlerror.HTTPError as exc:
            raw = exc.read().decode("utf-8")
            details: Any = None
            message = raw
            try:
                details = json.loads(raw) if raw else None
                if isinstance(details, dict):
                    message = str(details.get("error") or message)
                    issues = ((details.get("report") or {}).get("issues") or [])
                    if issues and isinstance(issues[0], dict) and issues[0].get("message"):
                        severity = f"{issues[0].get('severity')}: " if issues[0].get("severity") else ""
                        message = f"{message} ({severity}{issues[0]['message']})"
            except json.JSONDecodeError:
                pass
            raise EvalClientError(exc.code, message, url, details) from exc
        except (OSError, urlerror.URLError, json.JSONDecodeError) as exc:
            raise EvalClientError(0, str(exc), url) from exc
