from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Optional

from .client import (
    DATASET_ROW_OUTPUT_KEY,
    DATASET_VERSION_ID_KEY,
    EvalClient,
    resolve_eval_base_url,
)

META_CONTEXT_KEY = "__v2_context"
META_HELPERS_KEY = "__v2_helpers"
META_EXPECTED_TOOLS_KEY = "__v2_expectedTools"


def _parse_json(value: Any) -> Any:
    if not isinstance(value, str) or not value.strip():
        return None
    try:
        return json.loads(value)
    except json.JSONDecodeError:
        return None


def _ground_truth(row: Dict[str, Any], owner: str) -> str:
    value = str(row.get("groundTruth") or "").strip()
    if not value:
        raise ValueError(f"[{owner}] Missing groundTruth while pushing dataset")
    return value


def _assert_metadata(value: Any, path: str) -> None:
    if value is not None and not isinstance(value, dict):
        raise ValueError(f"[EvalDataset] {path} must be an object when provided")


class EvalDataset:
    _multi_turn = False

    def __init__(
        self,
        *,
        name: str,
        description: str = "",
        rows: Optional[List[Dict[str, Any]]] = None,
        goldens: Optional[List[Dict[str, Any]]] = None,
        source_type: str = "manual",
        source_metadata: Optional[Dict[str, Any]] = None,
    ):
        self.name = name
        self.description = description
        self.rows = rows if rows is not None else (goldens or [])
        self.goldens = self.rows
        self.source_type = source_type
        self.source_metadata = source_metadata or {}

    def push(self, *, base_url: Optional[str] = None, project_id: Optional[str] = None) -> None:
        client = EvalClient(resolve_eval_base_url(base_url))
        resolved_project = project_id or os.environ.get("EVAL_PROJECT_ID")
        dataset_id = client.find_or_create_dataset(
            self.name,
            self.description,
            resolved_project,
            self.source_type,
            self.source_metadata,
        )
        client.upload_examples(
            dataset_id,
            [
                {
                    "input": row.get("input"),
                    "groundTruth": _ground_truth(row, "EvalDataset"),
                    "context": row.get("context"),
                    "helpers": row.get("helpers"),
                    "expectedTools": row.get("expectedTools"),
                    "metadata": {
                        "caseId": row.get("id"),
                        **({DATASET_ROW_OUTPUT_KEY: row.get("output")} if row.get("output") is not None else {}),
                        **(row.get("metadata") or {}),
                    },
                }
                for row in self.rows
            ],
        )

    def pull(self, *, local: bool = False, base_url: Optional[str] = None) -> List[Dict[str, Any]]:
        if local:
            return self.rows
        client = EvalClient(resolve_eval_base_url(base_url))
        found = next((d for d in client.list_datasets() if d.get("name") == self.name), None)
        if not found:
            return self.rows
        examples = client.get_dataset_with_examples(str(found["id"])).get("examples") or []
        local_by_id = {row.get("id"): row for row in self.rows}
        pulled = []
        for example in examples:
            metadata = example.get("metadata") or {}
            case_id = metadata.get("caseId") if isinstance(metadata.get("caseId"), str) else example.get("id")
            local_row = local_by_id.get(case_id) or {}
            pulled.append({
                "id": case_id,
                "input": example.get("input"),
                "groundTruth": example.get("groundTruth") or example.get("goldenOutput") or "",
                "context": example.get("context") or _parse_json(metadata.get(META_CONTEXT_KEY)),
                "helpers": example.get("helpers") or _parse_json(metadata.get(META_HELPERS_KEY)),
                "expectedTools": example.get("expectedTools") or _parse_json(metadata.get(META_EXPECTED_TOOLS_KEY)),
                "metadata": metadata,
                **({"customMetrics": local_row.get("customMetrics")} if local_row.get("customMetrics") else {}),
            })
        return pulled


class ConversationEvalDataset:
    _multi_turn = True

    def __init__(
        self,
        *,
        name: str,
        description: str = "",
        rows: Optional[List[Dict[str, Any]]] = None,
        goldens: Optional[List[Dict[str, Any]]] = None,
    ):
        self.name = name
        self.description = description
        self.rows = rows if rows is not None else (goldens or [])
        self.goldens = self.rows
        for index, row in enumerate(self.rows):
            _assert_metadata(row.get("metadata"), f"rows[{index}].metadata")
            if not row.get("turns"):
                raise ValueError(f"[ConversationEvalDataset] rows[{index}].turns must be a non-empty array")
            for turn_index, turn in enumerate(row.get("turns") or []):
                if not str(turn.get("input") or "").strip():
                    raise ValueError(f"[ConversationEvalDataset] rows[{index}].turns[{turn_index}].input must be non-empty")
                if not str(turn.get("groundTruth") or "").strip():
                    raise ValueError(f"[ConversationEvalDataset] rows[{index}].turns[{turn_index}].groundTruth must be non-empty")
                _assert_metadata(turn.get("metadata"), f"rows[{index}].turns[{turn_index}].metadata")

    def push(self, *, base_url: Optional[str] = None, project_id: Optional[str] = None) -> None:
        client = EvalClient(resolve_eval_base_url(base_url))
        dataset_id = client.find_or_create_conversation_dataset(
            self.name,
            self.description,
            project_id or os.environ.get("EVAL_PROJECT_ID"),
        )
        client.add_conversation_rows_to_dataset({
            "datasetId": dataset_id,
            "versionLabel": "manual",
            "rows": [
                {
                    "turns": row.get("turns") or [],
                    "metadata": {"caseId": row.get("id"), **(row.get("metadata") or {})},
                }
                for row in self.rows
            ],
        })

    def pull(self, *, local: bool = False, base_url: Optional[str] = None) -> List[Dict[str, Any]]:
        if local:
            return self.rows
        client = EvalClient(resolve_eval_base_url(base_url))
        found = next((d for d in client.list_conversation_datasets() if d.get("name") == self.name), None)
        if not found:
            return self.rows
        examples = client.get_conversation_dataset(str(found["id"])).get("examples") or []
        local_by_id = {row.get("id"): row for row in self.rows}
        pulled = []
        for example in examples:
            metadata = example.get("metadata") or {}
            case_id = metadata.get("caseId") if isinstance(metadata.get("caseId"), str) else example.get("id")
            local_row = local_by_id.get(case_id) or {}
            pulled.append({
                "id": case_id,
                "versionId": example.get("versionId") or metadata.get(DATASET_VERSION_ID_KEY),
                "turns": [
                    {
                        "input": turn.get("userMessage") or turn.get("input") or "",
                        "groundTruth": turn.get("goldenResponse") or turn.get("groundTruth") or "",
                        "output": turn.get("output"),
                        "context": turn.get("context"),
                        "helpers": turn.get("helpers"),
                        "expectedTools": turn.get("expectedTools"),
                        "metadata": turn.get("metadata"),
                    }
                    for turn in example.get("turns") or []
                ],
                "metadata": metadata,
                **({"customTurnMetrics": local_row.get("customTurnMetrics")} if local_row.get("customTurnMetrics") else {}),
                **({"customConversationMetrics": local_row.get("customConversationMetrics")} if local_row.get("customConversationMetrics") else {}),
            })
        return pulled


def create_dataset(rows: List[Dict[str, Any]], name: str, **options: Any) -> Dict[str, Any]:
    base_url = options.pop("base_url", None)
    return EvalClient(resolve_eval_base_url(base_url)).create_dataset({"name": name, "rows": rows, **options})


def get_dataset(params: Dict[str, Any]) -> Dict[str, Any]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    return EvalClient(resolve_eval_base_url(base_url)).get_dataset(params)


def get_dataset_content(params: Dict[str, Any]) -> Dict[str, Any]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    return EvalClient(resolve_eval_base_url(base_url)).get_dataset_content(params)


def add_rows_to_dataset(params: Dict[str, Any]) -> Dict[str, Any]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    return EvalClient(resolve_eval_base_url(base_url)).add_rows_to_dataset(params)


def list_dataset_versions(params: Dict[str, Any]) -> List[Dict[str, Any]]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    dataset_id = params.get("datasetId") or params.get("dataset_id")
    return EvalClient(resolve_eval_base_url(base_url)).list_dataset_versions(str(dataset_id))


def add_conversation_rows_to_dataset(params: Dict[str, Any]) -> Dict[str, Any]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    return EvalClient(resolve_eval_base_url(base_url)).add_conversation_rows_to_dataset(params)


def list_conversation_dataset_versions(params: Dict[str, Any]) -> List[Dict[str, Any]]:
    params = dict(params)
    base_url = params.pop("base_url", None)
    dataset_id = params.get("datasetId") or params.get("dataset_id")
    return EvalClient(resolve_eval_base_url(base_url)).list_conversation_dataset_versions(str(dataset_id))
