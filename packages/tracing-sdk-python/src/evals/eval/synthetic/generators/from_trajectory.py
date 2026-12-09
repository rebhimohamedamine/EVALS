from __future__ import annotations

import json as _json
import re
from typing import Any, Dict, List

from ..llm_client import request_json_from_llm, resolve_synthetic_llm_config
from .common import first_date_column, first_numeric_column, first_table, normalize_difficulty, normalize_synthetic_name, schema_summary, with_case_prefix


def _normalize_log_id(log: Dict[str, Any], index: int) -> str:
    log_id = (log.get("id") or "").strip()
    return log_id or f"trajectory_{str(index + 1).zfill(3)}"


def _evolve_sql(sql: str, schema: Dict[str, Any]) -> str:
    normalized = re.sub(r";+\s*$", "", sql.strip())
    if not re.match(r"^\s*(select|with)\b", normalized, re.IGNORECASE):
        table = first_table(schema)
        table_name = table["name"] if table else "table_a"
        return f"SELECT * FROM {table_name} LIMIT 25"
    if re.search(r"\blimit\b", normalized, re.IGNORECASE):
        return normalized
    return f"{normalized} LIMIT 25"


def _evolve_question(question: str, schema: Dict[str, Any]) -> str:
    table = first_table(schema)
    table_name = table["name"] if table else "the main table"
    table_name_for_lookup = table["name"] if table else None
    numeric = first_numeric_column(schema, table_name_for_lookup)
    date_column = first_date_column(schema, table_name_for_lookup)
    base = re.sub(r"[?.!]\s*$", "", question)

    if date_column:
        return f"{base}, but focus on recent {table_name} records by {date_column}."
    return f"{base}, and return a compact sample ordered by {numeric}."


def _fallback_cases(schema: Dict[str, Any], trajectory_logs: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    cases: List[Dict[str, Any]] = []

    for index, log in enumerate(trajectory_logs):
        user_question = (log.get("userQuestion") or "").strip()
        if not user_question:
            continue
        source_id = _normalize_log_id(log, index)
        sql = (log.get("agentSql") or "").strip()

        cases.append({
            "id": "",
            "difficulty": "hard" if re.search(r"\bjoin|group by|with|over\s*\(", sql, re.IGNORECASE) else "medium",
            "expectedBehavior": "answer",
            "input": _evolve_question(user_question, schema),
            "goldenSql": _evolve_sql(sql, schema),
            "goldenInsight": "",
            "source": {
                "method": "from_trajectory",
                "sourceIds": [source_id],
                "strategies": ["evolve_question", "add_limit"],
                "complexityDelta": 1,
            },
        })

    index = 0
    while index < len(trajectory_logs) - 1:
        left = trajectory_logs[index]
        right = trajectory_logs[index + 1]
        index += 2
        if not left or not right:
            continue
        if not (left.get("userQuestion") or "").strip() or not (right.get("userQuestion") or "").strip():
            continue
        left_id = _normalize_log_id(left, index - 2)
        right_id = _normalize_log_id(right, index - 1)
        table = first_table(schema)
        table_name = table["name"] if table else "table_a"
        numeric = first_numeric_column(schema, table_name)

        left_sql = left.get("agentSql")
        golden_sql = (
            _evolve_sql(left_sql, schema)
            if left_sql and re.match(r"^\s*(select|with)\b", left_sql, re.IGNORECASE)
            else f"SELECT {numeric}, COUNT(*) AS total_count FROM {table_name} GROUP BY {numeric} ORDER BY total_count DESC LIMIT 10"
        )

        cases.append({
            "id": "",
            "difficulty": "hard",
            "expectedBehavior": "answer",
            "input": (
                f"Combine these historical intents: {left['userQuestion'].strip()} "
                f"Also account for: {right['userQuestion'].strip()}"
            ),
            "goldenSql": golden_sql,
            "goldenInsight": "",
            "source": {
                "method": "from_trajectory",
                "sourceIds": [left_id, right_id],
                "strategies": ["combine_questions"],
                "complexityDelta": 2,
            },
        })

    return cases


def generate_from_trajectory_cases(
    *, schema: Dict[str, Any], trajectory_logs: List[Dict[str, Any]], options: Dict[str, Any]
) -> List[Dict[str, Any]]:
    def fallback() -> Dict[str, Any]:
        cases = _fallback_cases(schema, trajectory_logs)
        return {
            "generated_test_cases": [
                {
                    "source_logs": (c.get("source") or {}).get("sourceIds") or [],
                    "evolution_applied": ", ".join((c.get("source") or {}).get("strategies") or []) or "fallback",
                    "new_question": c["input"],
                    "expected_sql": c["goldenSql"],
                    "complexity": c["difficulty"],
                    "complexity_change": (
                        f"+{(c.get('source') or {}).get('complexityDelta')}"
                        if (c.get("source") or {}).get("complexityDelta")
                        else "+1"
                    ),
                    "new_patterns": (c.get("source") or {}).get("strategies") or [],
                }
                for c in cases
            ]
        }

    config = resolve_synthetic_llm_config(options.get("llm"))
    payload = request_json_from_llm(
        config=config,
        system_prompt="You generate NL-to-SQL eval cases by learning from production agent trajectories. Return strict JSON only.",
        user_prompt=(
            f"Schema:\n{schema_summary(schema)}\n\n"
            f"Production trajectory logs:\n{_json.dumps(trajectory_logs, indent=2)}\n\n"
            "Generate evolved test cases that are meaningfully different from the source logs.\n"
            "Process to follow:\n"
            "1. Extract patterns: question type, tables, filters, time ranges, joins, aggregations.\n"
            "2. Evolve: combine logs, mutate thresholds/timeframes, add constraints, add aggregation or grouping.\n"
            "3. Validate mentally: question must be coherent and SQL must use only schema tables/columns.\n"
            'Return JSON {"generated_test_cases":[...]} where each case has source_logs, evolution_applied, '
            "new_question, expected_sql, complexity, complexity_change, new_patterns.\n"
            "SQL must be DuckDB-compatible read-only SELECT/WITH SQL. For month grouping use "
            "strftime(CAST(date_column AS DATE), '%Y-%m'), not SQLite argument order."
        ),
        fallback=fallback,
    )

    raw_cases = payload.get("generated_test_cases") if isinstance(payload, dict) and isinstance(payload.get("generated_test_cases"), list) else []
    cases = []
    for entry in raw_cases:
        if not isinstance(entry, dict):
            continue
        input_text = entry["new_question"].strip() if isinstance(entry.get("new_question"), str) else ""
        golden_sql = entry["expected_sql"].strip() if isinstance(entry.get("expected_sql"), str) else ""
        if not input_text or not golden_sql:
            continue
        source_logs = entry.get("source_logs")
        source_ids = [s for s in source_logs if isinstance(s, str)] if isinstance(source_logs, list) else []
        strategies = [entry["evolution_applied"]] if isinstance(entry.get("evolution_applied"), str) else []
        new_patterns_raw = entry.get("new_patterns")
        new_patterns = [p for p in new_patterns_raw if isinstance(p, str)] if isinstance(new_patterns_raw, list) else []

        complexity_delta = None
        change = entry.get("complexity_change")
        if isinstance(change, str) and "+" in change:
            digits = re.sub(r"\D+", "", change)
            if digits:
                complexity_delta = int(digits)

        cases.append({
            "id": "",
            "difficulty": normalize_difficulty(entry.get("complexity")),
            "expectedBehavior": "answer",
            "input": input_text,
            "goldenSql": golden_sql,
            "goldenInsight": "",
            "source": {
                "method": "from_trajectory",
                "sourceIds": source_ids,
                "strategies": [*strategies, *new_patterns],
                **({"complexityDelta": complexity_delta} if complexity_delta is not None else {}),
            },
        })

    result_cases = cases if cases else _fallback_cases(schema, trajectory_logs)
    result_cases = [{**c, "id": normalize_synthetic_name(c["id"])} for c in result_cases]
    return with_case_prefix(result_cases, "from_trajectory")
