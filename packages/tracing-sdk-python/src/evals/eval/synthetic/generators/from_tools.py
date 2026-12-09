from __future__ import annotations

from typing import Any, Dict, List

from ..llm_client import request_json_from_llm, resolve_synthetic_llm_config
from .common import find_join_pair, first_numeric_column, first_table, first_text_column, normalize_difficulty, normalize_expected_behavior, schema_summary, with_case_prefix


def _fallback_case_for_capability(schema: Dict[str, Any], capability: Dict[str, Any]) -> Dict[str, Any]:
    table = first_table(schema)
    table_name = table["name"] if table else "table_a"
    numeric = first_numeric_column(schema, table_name)
    text = first_text_column(schema, table_name)
    join = find_join_pair(schema)
    pattern = capability["patternName"].lower()

    if "join" in pattern and join:
        return {
            "id": "",
            "difficulty": "hard" if capability.get("complexity", 0) >= 3 else "medium",
            "expectedBehavior": "answer",
            "input": f"Show {join['leftTable']} records with matching {join['rightTable']} details.",
            "goldenSql": (
                f"SELECT l.*, r.* FROM {join['leftTable']} l JOIN {join['rightTable']} r "
                f"ON l.{join['leftColumn']} = r.{join['rightColumn']} LIMIT 25"
            ),
            "goldenInsight": "",
            "source": {"method": "from_tools", "requiredPattern": capability["patternName"]},
        }

    if "window" in pattern or "rank" in pattern:
        return {
            "id": "", "difficulty": "hard", "expectedBehavior": "answer",
            "input": f"Rank {table_name} rows by {numeric}.",
            "goldenSql": f"SELECT *, RANK() OVER (ORDER BY {numeric} DESC) AS rank_value FROM {table_name} LIMIT 25",
            "goldenInsight": "",
            "source": {"method": "from_tools", "requiredPattern": capability["patternName"]},
        }

    if "subquery" in pattern:
        return {
            "id": "", "difficulty": "hard", "expectedBehavior": "answer",
            "input": f"Find {table_name} rows where {numeric} is above the table average.",
            "goldenSql": f"SELECT * FROM {table_name} WHERE {numeric} > (SELECT AVG({numeric}) FROM {table_name}) LIMIT 25",
            "goldenInsight": "",
            "source": {"method": "from_tools", "requiredPattern": capability["patternName"]},
        }

    if "group" in pattern or "aggregation" in pattern:
        return {
            "id": "", "difficulty": "medium", "expectedBehavior": "answer",
            "input": f"Count {table_name} rows grouped by {text}.",
            "goldenSql": f"SELECT {text}, COUNT(*) AS total_count FROM {table_name} GROUP BY {text} ORDER BY total_count DESC LIMIT 10",
            "goldenInsight": "",
            "source": {"method": "from_tools", "requiredPattern": capability["patternName"]},
        }

    return {
        "id": "",
        "difficulty": "medium" if capability.get("complexity", 0) >= 3 else "easy",
        "expectedBehavior": "answer",
        "input": f"List sample {table_name} records ordered by {numeric}.",
        "goldenSql": f"SELECT * FROM {table_name} ORDER BY {numeric} DESC LIMIT 10",
        "goldenInsight": "",
        "source": {"method": "from_tools", "requiredPattern": capability["patternName"]},
    }


def _parse_tool_cases(payload: Dict[str, Any]) -> List[Dict[str, Any]]:
    raw_cases = payload.get("cases") if isinstance(payload.get("cases"), list) else []
    cases = []
    for raw in raw_cases:
        if not isinstance(raw, dict):
            continue
        question = raw["question"].strip() if isinstance(raw.get("question"), str) else ""
        golden_sql = raw["goldenSql"].strip() if isinstance(raw.get("goldenSql"), str) else ""
        pattern_name = raw["patternName"].strip() if isinstance(raw.get("patternName"), str) else ""
        if not question or not golden_sql or not pattern_name:
            continue
        cases.append({
            "id": "",
            "difficulty": normalize_difficulty(raw.get("difficulty")),
            "expectedBehavior": normalize_expected_behavior(raw.get("expectedBehavior")),
            "input": question,
            "goldenSql": golden_sql,
            "goldenInsight": "",
            "source": {"method": "from_tools", "requiredPattern": pattern_name},
        })
    return cases


def generate_from_tools_cases(
    *, schema: Dict[str, Any], capabilities: List[Dict[str, Any]], options: Dict[str, Any]
) -> List[Dict[str, Any]]:
    capabilities = [c for c in capabilities if c.get("patternName", "").strip()]
    if not capabilities:
        return []

    config = resolve_synthetic_llm_config(options.get("llm"))

    def fallback() -> Dict[str, Any]:
        entries = []
        for capability in capabilities:
            item = _fallback_case_for_capability(schema, capability)
            entries.append({
                "patternName": capability["patternName"],
                "difficulty": item["difficulty"],
                "expectedBehavior": item["expectedBehavior"],
                "question": item["input"],
                "goldenSql": item["goldenSql"],
            })
        return {"cases": entries}

    import json as _json

    payload = request_json_from_llm(
        config=config,
        system_prompt="You create NL-to-SQL eval cases that each require a named SQL capability. Return strict JSON only.",
        user_prompt=(
            f"Domain: {schema['domain']}\n"
            f"Schema:\n{schema_summary(schema)}\n\n"
            f"Capabilities:\n{_json.dumps(capabilities, indent=2)}\n\n"
            'Return JSON object {"cases":[...]} with one or more cases per capability.\n'
            "Each case must contain patternName, difficulty, expectedBehavior, question, goldenSql.\n"
            "Use DuckDB-compatible read-only SQL. Do not invent tables or columns. For month grouping "
            "use strftime(CAST(date_column AS DATE), '%Y-%m')."
        ),
        fallback=fallback,
    )

    parsed = _parse_tool_cases(payload if isinstance(payload, dict) else {})
    fallback_cases = [_fallback_case_for_capability(schema, c) for c in capabilities]
    return with_case_prefix(parsed if parsed else fallback_cases, "from_tools")
