"""Benchmark import helpers for qwery-eval.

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