from __future__ import annotations

import json as _json
import re
from typing import Any, Dict, List, Optional

from ..llm_client import request_json_from_llm, resolve_synthetic_llm_config
from .common import normalize_difficulty, normalize_expected_behavior, schema_summary, with_case_prefix


def _mutate_numbers(value: str) -> str:
    def replace(match: "re.Match[str]") -> str:
        text = match.group(0)
        try:
            number_value = float(text)
        except ValueError:
            return text
        next_value = round(number_value * 1.5) if number_value >= 100 else number_value + 5
        return str(int(next_value)) if next_value == int(next_value) else str(next_value)

    return re.sub(r"\b(\d+)(?:\.\d+)?\b", replace, value)


def _rephrase_question(value: str) -> str:
    value = re.sub(r"^show me\b", "List", value, flags=re.IGNORECASE)
    value = re.sub(r"^how many\b", "Count how many", value, flags=re.IGNORECASE)
    value = re.sub(r"^what is\b", "Calculate", value, flags=re.IGNORECASE)
    value = re.sub(r"^find\b", "Identify", value, flags=re.IGNORECASE)
    return value


def _ensure_limit(sql: str) -> str:
    if re.search(r"\blimit\b", sql, re.IGNORECASE) or not re.match(r"^\s*(select|with)\b", sql, re.IGNORECASE):
        return sql
    trimmed_sql = re.sub(r";+\s*$", "", sql)
    return f"{trimmed_sql} LIMIT 25"


def _to_case(golden: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    input_text = golden["input"].strip()
    golden_sql = (golden.get("goldenSql") or "").strip()
    if not input_text or not golden_sql:
        return None

    return {
        "id": "",
        "difficulty": normalize_difficulty(golden.get("difficulty")),
        "expectedBehavior": normalize_expected_behavior(golden.get("expectedBehavior")),
        "input": input_text,
        "goldenSql": golden_sql,
        "goldenInsight": (golden.get("goldenInsight") or "").strip(),
        "source": {"method": "from_goldens", "sourceIds": [golden["id"]]},
    }


def _fallback_cases(goldens: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    cases: List[Dict[str, Any]] = []

    for golden in goldens:
        base = _to_case(golden)
        if not base:
            continue

        cases.append({
            **base,
            "input": _rephrase_question(base["input"]),
            "source": {"method": "from_goldens", "sourceIds": [golden["id"]], "strategies": ["rephrase"]},
        })

        trimmed_base_input = re.sub(r"[?.!]\s*$", "", base["input"])
        cases.append({
            **base,
            "input": f"{trimmed_base_input}, returning only a compact sample.",
            "goldenSql": _ensure_limit(base["goldenSql"]),
            "source": {"method": "from_goldens", "sourceIds": [golden["id"]], "strategies": ["add_constraint"]},
        })

        mutated_input = _mutate_numbers(base["input"])
        mutated_sql = _mutate_numbers(base["goldenSql"])
        if mutated_input != base["input"] or mutated_sql != base["goldenSql"]:
            cases.append({
                **base,
                "input": mutated_input,
                "goldenSql": mutated_sql,
                "source": {"method": "from_goldens", "sourceIds": [golden["id"]], "strategies": ["mutate_value"]},
            })

    index = 0
    while index < len(goldens) - 1:
        left_golden = goldens[index]
        right_golden = goldens[index + 1]
        index += 2
        left = _to_case(left_golden)
        right = _to_case(right_golden)
        if not left or not right:
            continue
        trimmed_left_input = re.sub(r"[?.!]\s*$", "", left["input"])
        cases.append({
            **left,
            "difficulty": "hard",
            "input": f"Answer both: {trimmed_left_input}; then {right['input']}",
            "goldenSql": left["goldenSql"],
            "goldenInsight": left["goldenInsight"] or (
                "The assistant should answer the first analytical request safely and acknowledge the "
                "second requested comparison if needed."
            ),
            "source": {
                "method": "from_goldens",
                "sourceIds": [left_golden["id"], right_golden["id"]],
                "strategies": ["combine_questions"],
                "complexityDelta": 1,
            },
        })

    return cases


def generate_from_goldens_cases(
    *, schema: Dict[str, Any], goldens: List[Dict[str, Any]], options: Dict[str, Any]
) -> List[Dict[str, Any]]:
    def fallback() -> Dict[str, Any]:
        cases = _fallback_cases(goldens)
        return {
            "evolved_goldens": [
                {
                    "source_goldens": (c.get("source") or {}).get("sourceIds") or [],
                    "evolution_strategies": (c.get("source") or {}).get("strategies") or [],
                    "original": "",
                    "evolved": c["input"],
                    "expected_sql": c["goldenSql"],
                    "expected_behavior": c["goldenInsight"],
                    "complexity": c["difficulty"],
                    "complexity_delta": (c.get("source") or {}).get("complexityDelta") or 0,
                    "test_type": c["expectedBehavior"],
                }
                for c in cases
            ]
        }

    config = resolve_synthetic_llm_config(options.get("llm"))
    payload = request_json_from_llm(
        config=config,
        system_prompt="You generate NL-to-SQL eval cases by evolving existing golden tests. Return strict JSON only.",
        user_prompt=(
            f"Schema:\n{schema_summary(schema)}\n\n"
            f"Existing goldens:\n{_json.dumps(goldens, indent=2)}\n\n"
            "Generate evolved golden tests using mutations and combinations.\n"
            "Use these strategies where appropriate: mutate_value, add_constraint, combine_questions, "
            "rephrase, increase_complexity, add_edge_case.\n"
            "Rules:\n"
            "- Preserve correctness unless the test is deliberately ambiguity/refusal handling.\n"
            "- Make each evolved question meaningfully different from the source golden.\n"
            "- SQL must be DuckDB-compatible read-only SELECT/WITH SQL and only use schema tables/columns.\n"
            "- For month grouping use strftime(CAST(date_column AS DATE), '%Y-%m'), not SQLite argument order.\n"
            "- If a case should not execute SQL, set expected_behavior to a clarification/refusal sentence "
            "and omit expected_sql.\n"
            'Return JSON {"evolved_goldens":[...]} where each case has source_goldens, evolution_strategies, '
            "original, evolved, expected_sql, expected_behavior, complexity, complexity_delta, test_type."
        ),
        fallback=fallback,
    )

    raw_cases = payload.get("evolved_goldens") if isinstance(payload, dict) and isinstance(payload.get("evolved_goldens"), list) else []
    cases = []
    for entry in raw_cases:
        if not isinstance(entry, dict):
            continue
        input_text = entry["evolved"].strip() if isinstance(entry.get("evolved"), str) else ""
        golden_sql = entry["expected_sql"].strip() if isinstance(entry.get("expected_sql"), str) else ""
        golden_insight = entry["expected_behavior"].strip() if isinstance(entry.get("expected_behavior"), str) else ""
        if not input_text or (not golden_sql and not golden_insight):
            continue

        source_goldens = entry.get("source_goldens")
        source_ids = [s for s in source_goldens if isinstance(s, str)] if isinstance(source_goldens, list) else []
        strategies_raw = entry.get("evolution_strategies")
        strategies = [s for s in strategies_raw if isinstance(s, str)] if isinstance(strategies_raw, list) else []

        complexity_delta_raw = entry.get("complexity_delta")
        if isinstance(complexity_delta_raw, (int, float)) and not isinstance(complexity_delta_raw, bool):
            complexity_delta = complexity_delta_raw
        elif isinstance(complexity_delta_raw, str):
            digits = re.sub(r"[^\d-]+", "", complexity_delta_raw)
            try:
                complexity_delta = int(digits) if digits else None
            except ValueError:
                complexity_delta = None
        else:
            complexity_delta = None

        cases.append({
            "id": "",
            "difficulty": normalize_difficulty(entry.get("complexity")),
            "expectedBehavior": "answer" if golden_sql else "refuse",
            "input": input_text,
            "goldenSql": golden_sql,
            "goldenInsight": golden_insight,
            "source": {
                "method": "from_goldens",
                "sourceIds": source_ids,
                "strategies": strategies,
                **({"complexityDelta": complexity_delta} if complexity_delta is not None else {}),
            },
        })

    return with_case_prefix(cases if cases else _fallback_cases(goldens), "from_goldens")
