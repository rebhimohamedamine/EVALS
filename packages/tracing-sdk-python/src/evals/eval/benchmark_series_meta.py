from __future__ import annotations

from typing import Any, Dict, Optional

_BIRD_MINI_SERIES_IDS = {"bird", "bird-mini"}


def build_benchmark_run_meta(
    *,
    config_benchmark: str,
    dataset_name: str,
    source_metadata: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    source_benchmark_id = (
        source_metadata.get("benchmarkId")
        if isinstance(source_metadata, dict) and isinstance(source_metadata.get("benchmarkId"), str)
        else config_benchmark
    )

    if config_benchmark in _BIRD_MINI_SERIES_IDS or source_benchmark_id in _BIRD_MINI_SERIES_IDS:
        return {"benchmarkId": "bird"}

    return {"benchmarkId": config_benchmark, "title": dataset_name}
