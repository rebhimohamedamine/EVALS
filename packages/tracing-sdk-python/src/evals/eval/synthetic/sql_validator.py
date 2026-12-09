from __future__ import annotations

import sqlite3
import time
from typing import Any, Dict, List


def _is_read_only_sql(sql: str) -> bool:
    normalized = sql.strip().lower()
    return normalized.startswith("select") or normalized.startswith("with")


def _normalize_for_json(value: Any) -> Any:
    if isinstance(value, bytes):
        return value.decode("utf-8", errors="replace")
    return value


def _run_sql(sqlite_path: str, sql: str) -> Dict[str, Any]:
    if not _is_read_only_sql(sql):
        return {"ok": False, "rowCount": 0, "rows": [], "executionTimeMs": 0, "error": "Only read-only SELECT/WITH SQL is allowed."}

    # Unlike the TS source (which executes against DuckDB with an ATTACHed
    # SQLite catalog and a strftime-argument-order rewrite for DuckDB's
    # dialect), this runs directly against the real SQLite file we wrote in
    # schema_builder.py — no dialect translation needed, since we're already
    # in SQLite's own dialect.
    started = time.perf_counter()
    try:
        conn = sqlite3.connect(sqlite_path)
        conn.row_factory = sqlite3.Row
        try:
            cursor = conn.execute(sql)
            rows = [{key: _normalize_for_json(row[key]) for key in row.keys()} for row in cursor.fetchall()]
        finally:
            conn.close()
        execution_time_ms = (time.perf_counter() - started) * 1000
        return {"ok": True, "rowCount": len(rows), "rows": rows, "executionTimeMs": execution_time_ms}
    except Exception as exc:  # noqa: BLE001
        return {"ok": False, "rowCount": 0, "rows": [], "executionTimeMs": 0, "error": str(exc)}


def validate_synthetic_cases(*, sqlite_path: str, candidates: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    validated: List[Dict[str, Any]] = []

    for case_item in candidates:
        if case_item.get("expectedBehavior") == "refuse":
            validated.append(case_item)
            continue

        execution = _run_sql(sqlite_path, case_item["goldenSql"])
        if not execution["ok"]:
            print(f"[synthetic-validate] Skipping {case_item['id']}: SQL failed ({execution.get('error') or 'unknown error'})")
            continue
        if execution["rowCount"] == 0:
            print(f"[synthetic-validate] Skipping {case_item['id']}: SQL returned empty result")
            continue

        validated.append({
            **case_item,
            "validation": {"rowCount": execution["rowCount"], "preview": execution["rows"][:3]},
        })

    return validated
