from __future__ import annotations

import json
import os
from typing import Any, Dict, List, Optional

from .case_generator import get_synthetic_target_counts
from .generators.from_goldens import generate_from_goldens_cases
from .generators.from_scratch import generate_from_scratch_cases
from .generators.from_tools import generate_from_tools_cases
from .generators.from_trajectory import generate_from_trajectory_cases
from .insight_generator import attach_golden_insights
from .schema_builder import build_synthetic_schema_and_sqlite
from .sql_validator import validate_synthetic_cases

_DIFFICULTIES = ["easy", "medium", "hard", "ambiguous", "adversarial"]


def _normalize_domain(value: str) -> str:
    import re

    normalized = value.strip().lower()
    normalized = re.sub(r"[^a-z0-9_]+", "_", normalized)
    normalized = re.sub(r"_+", "_", normalized)
    normalized = normalized.strip("_")
    return normalized or "synthetic_domain"


def _with_defaults(options: Dict[str, Any]) -> Dict[str, Any]:
    domain = _normalize_domain(options["domain"])
    output_root = os.path.abspath(options["outputRoot"])

    return {
        **options,
        "domain": domain,
        "outputRoot": output_root,
        "method": options.get("method") or "from_scratch",
        "seed": options["seed"] if options.get("seed") is not None else 42,
    }


def _read_json_file(path: str) -> Any:
    with open(os.path.abspath(path), "r", encoding="utf-8") as handle:
        return json.load(handle)


def _load_schema(path: Optional[str]) -> Optional[Dict[str, Any]]:
    if not path or not os.path.exists(os.path.abspath(path)):
        return None
    parsed = _read_json_file(path)
    if not isinstance(parsed, dict):
        return None
    if not isinstance(parsed.get("tables"), list) or not isinstance(parsed.get("domain"), str):
        return None
    return parsed


def _load_capabilities(path: Optional[str]) -> List[Dict[str, Any]]:
    if not path or not os.path.exists(os.path.abspath(path)):
        return []
    parsed = _read_json_file(path)
    if isinstance(parsed, list):
        raw = parsed
    elif isinstance(parsed, dict) and isinstance(parsed.get("sql_capabilities"), list):
        raw = parsed["sql_capabilities"]
    elif isinstance(parsed, dict) and isinstance(parsed.get("capabilities"), list):
        raw = parsed["capabilities"]
    else:
        raw = []

    result = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        pattern_name = entry.get("patternName") if isinstance(entry.get("patternName"), str) else (
            entry.get("pattern_name") if isinstance(entry.get("pattern_name"), str) else ""
        )
        if not pattern_name.strip():
            continue
        complexity = entry.get("complexity")
        if not isinstance(complexity, (int, float)) or isinstance(complexity, bool):
            try:
                complexity = int(str(entry.get("complexity") or "1"))
            except ValueError:
                complexity = 1
        item: Dict[str, Any] = {"patternName": pattern_name, "complexity": complexity}
        examples = entry.get("examples")
        if isinstance(examples, list):
            item["examples"] = [e for e in examples if isinstance(e, str)]
        required_features = entry.get("requiredFeatures")
        if isinstance(required_features, list):
            item["requiredFeatures"] = [e for e in required_features if isinstance(e, str)]
        result.append(item)
    return result


def _load_trajectory_logs(path: Optional[str]) -> List[Dict[str, Any]]:
    if not path or not os.path.exists(os.path.abspath(path)):
        return []
    parsed = _read_json_file(path)
    if isinstance(parsed, list):
        raw = parsed
    elif isinstance(parsed, dict) and isinstance(parsed.get("content"), list):
        raw = parsed["content"]
    elif isinstance(parsed, dict) and isinstance(parsed.get("trajectory_logs"), list):
        raw = parsed["trajectory_logs"]
    else:
        raw = []

    result = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            continue
        user_question = entry.get("userQuestion") if isinstance(entry.get("userQuestion"), str) else (
            entry.get("user_question") if isinstance(entry.get("user_question"), str) else ""
        )
        if not user_question.strip():
            continue
        result.append({
            "id": entry.get("id") if isinstance(entry.get("id"), str) else f"log_{index + 1}",
            "timestamp": entry.get("timestamp") if isinstance(entry.get("timestamp"), str) else None,
            "database": entry.get("database") if isinstance(entry.get("database"), str) else None,
            "userQuestion": user_question,
            "agentSql": entry.get("agentSql") if isinstance(entry.get("agentSql"), str) else (
                entry.get("agent_sql") if isinstance(entry.get("agent_sql"), str) else None
            ),
            "agentAnswer": entry.get("agentAnswer") if isinstance(entry.get("agentAnswer"), str) else (
                entry.get("agent_answer") if isinstance(entry.get("agent_answer"), str) else None
            ),
        })
    return result


def _load_goldens(path: Optional[str]) -> List[Dict[str, Any]]:
    if not path or not os.path.exists(os.path.abspath(path)):
        return []
    parsed = _read_json_file(path)
    if isinstance(parsed, list):
        raw = parsed
    elif isinstance(parsed, dict) and isinstance(parsed.get("goldens"), list):
        raw = parsed["goldens"]
    elif isinstance(parsed, dict) and isinstance(parsed.get("existing_goldens"), list):
        raw = parsed["existing_goldens"]
    elif isinstance(parsed, dict) and isinstance(parsed.get("cases"), list):
        raw = parsed["cases"]
    else:
        raw = []

    result = []
    for index, entry in enumerate(raw):
        if not isinstance(entry, dict):
            continue
        input_text = entry.get("input") if isinstance(entry.get("input"), str) else (
            entry.get("question") if isinstance(entry.get("question"), str) else ""
        )
        if not input_text.strip():
            continue
        golden: Dict[str, Any] = {
            "id": entry.get("id") if isinstance(entry.get("id"), str) else f"golden_{index + 1}",
            "input": input_text,
        }
        golden_sql = entry.get("goldenSql") if isinstance(entry.get("goldenSql"), str) else (
            entry.get("expected_sql") if isinstance(entry.get("expected_sql"), str) else None
        )
        if golden_sql is not None:
            golden["goldenSql"] = golden_sql
        golden_insight = entry.get("goldenInsight") if isinstance(entry.get("goldenInsight"), str) else (
            entry.get("expected_behavior") if isinstance(entry.get("expected_behavior"), str) else None
        )
        if golden_insight is not None:
            golden["goldenInsight"] = golden_insight
        if isinstance(entry.get("difficulty"), str):
            golden["difficulty"] = entry["difficulty"]
        if isinstance(entry.get("expectedBehavior"), str):
            golden["expectedBehavior"] = "refuse" if entry["expectedBehavior"] == "refuse" else "answer"
        result.append(golden)
    return result


def _to_goldens(cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    return [
        {
            "id": c["id"], "input": c["input"], "goldenSql": c["goldenSql"],
            "goldenInsight": c["goldenInsight"], "difficulty": c["difficulty"], "expectedBehavior": c["expectedBehavior"],
        }
        for c in cases
    ]


def _dedupe_cases(cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    seen = set()
    deduped = []
    for case_item in cases:
        key = f"{case_item['input'].strip().lower()}::{case_item['goldenSql'].strip().lower()}"
        if key in seen:
            continue
        seen.add(key)
        deduped.append(case_item)
    return deduped


def _generate_cases_for_method(
    *, method: str, schema: Dict[str, Any], options: Dict[str, Any],
    capabilities: List[Dict[str, Any]], trajectory_logs: List[Dict[str, Any]], goldens: List[Dict[str, Any]],
) -> List[Dict[str, Any]]:
    if method == "from_tools":
        return generate_from_tools_cases(schema=schema, capabilities=capabilities, options=options)
    if method == "from_trajectory":
        return generate_from_trajectory_cases(schema=schema, trajectory_logs=trajectory_logs, options=options)
    if method == "from_goldens":
        return generate_from_goldens_cases(schema=schema, goldens=goldens, options=options)
    return generate_from_scratch_cases(schema=schema, options=options)


def generate_synthetic_dataset(options: Dict[str, Any]) -> Dict[str, Any]:
    resolved = _with_defaults(options)
    domain_dir = os.path.join(resolved["outputRoot"], resolved["domain"])
    sqlite_path = os.path.join(domain_dir, f"{resolved['domain']}.sqlite")
    dataset_path = os.path.join(domain_dir, f"{resolved['domain']}.dataset.json")
    cases_path = os.path.join(domain_dir, f"{resolved['domain']}.cases.json")

    schema = build_synthetic_schema_and_sqlite(
        options=resolved, sqlite_path=sqlite_path, schema=_load_schema(resolved.get("schemaPath"))
    )

    capabilities = _load_capabilities(resolved.get("capabilitiesPath"))
    trajectory_logs = _load_trajectory_logs(resolved.get("trajectoryPath"))
    goldens = _load_goldens(resolved.get("goldensPath"))

    if resolved["method"] == "hybrid":
        scratch_cases = generate_from_scratch_cases(schema=schema, options=resolved)
        tool_cases = generate_from_tools_cases(schema=schema, capabilities=capabilities, options=resolved)
        trajectory_cases = generate_from_trajectory_cases(schema=schema, trajectory_logs=trajectory_logs, options=resolved)
        golden_cases = generate_from_goldens_cases(
            schema=schema,
            goldens=goldens if goldens else _to_goldens([*scratch_cases, *tool_cases]),
            options=resolved,
        )
        candidate_cases = [*scratch_cases, *tool_cases, *trajectory_cases, *golden_cases]
    else:
        candidate_cases = _generate_cases_for_method(
            method=resolved["method"], schema=schema, options=resolved,
            capabilities=capabilities, trajectory_logs=trajectory_logs, goldens=goldens,
        )

    candidate_cases = _dedupe_cases(candidate_cases)
    validated_cases = validate_synthetic_cases(sqlite_path=sqlite_path, candidates=candidate_cases)

    target_counts = get_synthetic_target_counts(resolved)

    def counts_by_difficulty(cases: List[Dict[str, Any]]) -> Dict[str, int]:
        return {d: sum(1 for c in cases if c["difficulty"] == d) for d in _DIFFICULTIES}

    current_counts = counts_by_difficulty(validated_cases)
    has_missing = any(current_counts[d] < target_counts[d] for d in _DIFFICULTIES)

    if has_missing:
        fallback_candidates = generate_from_scratch_cases(schema=schema, options=resolved, force_fallback=True)
        fallback_validated = validate_synthetic_cases(sqlite_path=sqlite_path, candidates=fallback_candidates)

        merged = list(validated_cases)
        seen = {c["id"] for c in merged}
        merged_counts = counts_by_difficulty(merged)

        for fallback_case in fallback_validated:
            required = target_counts[fallback_case["difficulty"]]
            if merged_counts[fallback_case["difficulty"]] >= required:
                continue
            case_id = fallback_case["id"]
            if case_id in seen:
                suffix = 1
                while f"{case_id}__fallback{suffix}" in seen:
                    suffix += 1
                case_id = f"{case_id}__fallback{suffix}"
            merged.append({**fallback_case, "id": case_id})
            seen.add(case_id)
            merged_counts[fallback_case["difficulty"]] += 1

        validated_cases = merged

    enriched_cases = attach_golden_insights(options=resolved, cases=validated_cases)

    from datetime import datetime, timezone

    dataset: Dict[str, Any] = {
        "version": "synthetic-v2",
        "domain": resolved["domain"],
        "createdAt": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "schema": schema,
        "datasource": {
            "dbId": resolved["domain"],
            "rootDir": resolved["outputRoot"],
            "sqlitePath": sqlite_path,
            "datasourceId": f"synthetic-{resolved['domain']}",
            "datasourceName": f"synthetic-{resolved['domain']}",
            "datasourceProvider": "duckdb",
            "datasourceDriver": "duckdb.default",
            "datasourceKind": "embedded",
            "datasourceConfig": {
                "database": os.path.join(os.getcwd(), ".tmp", "internal-agent", "bird-single-turn", f"{resolved['domain']}.duckdb"),
            },
        },
        "cases": enriched_cases,
    }

    os.makedirs(domain_dir, exist_ok=True)
    with open(dataset_path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(dataset, indent=2) + "\n")
    with open(cases_path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(dataset["cases"], indent=2) + "\n")

    return {"dataset": dataset, "datasetPath": dataset_path, "sqlitePath": sqlite_path, "casesPath": cases_path}
