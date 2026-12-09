"""Benchmark import helpers for evals.

Thin wrapper over the backend's ``POST /datasource/benchmark/<name>``
endpoints. Benchmark import (download, parsing, dataset creation) happens
server-side; this module just issues the HTTP request and returns the
result. Pass the benchmark name (``"bird"``, ``"wikisql"``, ``"spider"``,
``"spider2-lite"``, ``"relbench"``, ``"beaver"``) and a body matching that
benchmark's import schema.

The BEAVER dataset is gated on Hugging Face, so the backend must be able
to authenticate with the Hub (``huggingface-cli login`` or ``HF_TOKEN``)
before importing BEAVER.
"""

from __future__ import annotations

import os
from typing import Any, Dict, Optional

from .client import EvalClient


def load_benchmark(
    client: EvalClient,
    name: str,
    *,
    body: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    """Issue ``POST /datasource/benchmark/<name>`` and return the response.

    ``name`` is the benchmark id (e.g. ``"bird"``, ``"spider"``, ``"beaver"``).
    ``body`` is the benchmark-specific import payload (matches the Zod schema
    of the corresponding backend route). ``appendBenchmarkFile`` defaults to
    ``True`` when omitted.
    """
    payload: Dict[str, Any] = dict(body or {})
    payload.setdefault("appendBenchmarkFile", True)
    return client._request("POST", f"/datasource/benchmark/{name}", payload)


_BIRD_VARIANT_DEFAULTS = {
    "bird-mini": {"split": "mini_dev_sqlite", "datasetName": "benchmark-bird-mini-mini_dev_sqlite-all"},
    "bird-dev": {"split": "dev_20251106", "datasetName": "benchmark-bird-dev-dev_20251106-all"},
    "bird-train": {"split": "train", "datasetName": "benchmark-bird-train-train-all"},
}


def _load_bird_variant(client: EvalClient, variant: str, body: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    body = dict(body or {})
    defaults = _BIRD_VARIANT_DEFAULTS[variant]
    payload: Dict[str, Any] = {
        "projectId": body.get("projectId") or os.environ.get("EVAL_PROJECT_ID") or "qwery-core",
        "split": body.get("split") or defaults["split"],
        "datasetName": body.get("datasetName") or defaults["datasetName"],
        "appendBenchmarkFile": body["appendBenchmarkFile"] if body.get("appendBenchmarkFile") is not None else True,
        "forceReimport": body.get("forceReimport") or False,
    }
    for key in ("phase", "config", "task", "tasks", "difficulty", "limit", "datasourceRoot", "sqliteRoot"):
        if body.get(key):
            payload[key] = body[key]
    return client._request("POST", f"/datasource/benchmark/{variant}", payload)


def load_bird_mini_benchmark(client: EvalClient, *, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return _load_bird_variant(client, "bird-mini", body)


def load_bird_dev_benchmark(client: EvalClient, *, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return _load_bird_variant(client, "bird-dev", body)


def load_bird_train_benchmark(client: EvalClient, *, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return _load_bird_variant(client, "bird-train", body)


def load_bird_benchmark(client: EvalClient, *, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    return load_bird_mini_benchmark(client, body=body)


def load_wiki_sql_benchmark(client: EvalClient, *, body: Optional[Dict[str, Any]] = None) -> Dict[str, Any]:
    body = dict(body or {})
    payload: Dict[str, Any] = {
        "projectId": body.get("projectId") or os.environ.get("EVAL_PROJECT_ID") or "qwery-core",
        "split": body.get("split") or "dev",
        "datasetName": body.get("datasetName") or "benchmark-wikisql-dev-all",
        "appendBenchmarkFile": body["appendBenchmarkFile"] if body.get("appendBenchmarkFile") is not None else True,
    }
    for key in ("tableId", "tableIds", "limit", "dataDir", "downloadUrl"):
        if body.get(key):
            payload[key] = body[key]
    return client._request("POST", "/datasource/benchmark/wikisql", payload)