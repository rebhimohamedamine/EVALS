from __future__ import annotations

import os
from typing import Any, Dict, List, Optional


def duckdb_sibling_from_sqlite_path(sqlite_path: str) -> str:
    if sqlite_path.lower().endswith(".sqlite"):
        return sqlite_path[: -len(".sqlite")] + ".duckdb"
    return sqlite_path


def _bird_benchmark_roots(metadata: Dict[str, Any]) -> List[str]:
    roots: List[str] = []
    datasource_root = metadata.get("datasourceRoot")
    if isinstance(datasource_root, str) and datasource_root:
        roots.append(datasource_root)

    for env_key in (
        "BIRD_DATA_DIR",
        "BIRD_SQLITE_ROOT",
        "BIRD_DATASET_ROOT",
        "BIRD_DB_ROOT",
        "BIRD_DATASOURCE_ROOT",
        "QWERY_EVAL_BIRD_ROOT",
    ):
        value = os.environ.get(env_key)
        if value:
            roots.append(value)

    evals_benchmark_root = os.path.abspath(
        os.path.join(os.getcwd(), "..", "..", "evals", "apps", "ai-agent-eval", "data", "benchmark")
    )
    variant_id = metadata.get("benchmarkId")
    if variant_id in ("bird-mini", "bird"):
        roots.append(os.path.join(evals_benchmark_root, "bird-mini"))
    elif variant_id == "bird-dev":
        roots.append(os.path.join(evals_benchmark_root, "bird-dev"))
    elif variant_id == "bird-train":
        roots.append(os.path.join(evals_benchmark_root, "bird-train"))
    else:
        roots.extend([
            os.path.join(evals_benchmark_root, "bird-dev"),
            os.path.join(evals_benchmark_root, "bird-mini"),
            os.path.join(evals_benchmark_root, "bird-train"),
        ])

    deduped: List[str] = []
    for root in roots:
        if root not in deduped:
            deduped.append(root)
    return deduped


def resolve_bird_duckdb_database_path(metadata: Dict[str, Any]) -> Optional[str]:
    explicit = metadata.get("duckdbPath")
    if isinstance(explicit, str) and explicit and os.path.exists(explicit):
        return explicit

    for sqlite_key in ("sqlitePath", "datasourcePath"):
        sqlite_path = metadata.get(sqlite_key)
        if isinstance(sqlite_path, str) and sqlite_path:
            sibling = duckdb_sibling_from_sqlite_path(sqlite_path)
            if os.path.exists(sibling):
                return sibling

    bird_db_id = metadata.get("birdDbId") or metadata.get("benchmarkTask")
    if not isinstance(bird_db_id, str) or not bird_db_id:
        return None

    for root in _bird_benchmark_roots(metadata):
        normalized = os.path.join(root, "database", bird_db_id, f"{bird_db_id}.duckdb")
        if os.path.exists(normalized):
            return normalized
        legacy = os.path.join(root, "dev_databases", bird_db_id, f"{bird_db_id}.duckdb")
        if os.path.exists(legacy):
            return legacy

    return None
