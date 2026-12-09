from __future__ import annotations

import json
import os
import re
import sys
from typing import Any, Dict, List, Optional

from ..client import EvalClient
from ..dataset import create_dataset
from .llm_client import request_json_from_llm, resolve_synthetic_llm_config
from .pipeline import generate_synthetic_dataset


def _infer_column_type(column: str) -> str:
    if re.search(r"(^id$|_id$|count|quantity|rank)", column, re.IGNORECASE):
        return "integer"
    if re.search(r"(amount|revenue|price|rating|total|spent|value|score)", column, re.IGNORECASE):
        return "number"
    if re.search(r"(date|time|created|signup|updated|at$)", column, re.IGNORECASE):
        return "date"
    if re.search(r"^(is_|has_|active|deleted|discontinued)", column, re.IGNORECASE):
        return "boolean"
    return "text"


def _singular(value: str) -> str:
    return re.sub(r"s$", "", value, flags=re.IGNORECASE)


def _is_full_schema(value: Any) -> bool:
    return isinstance(value, dict) and isinstance(value.get("tables"), list) and isinstance(value.get("domain"), str)


def _to_schema(input_value: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    if _is_full_schema(input_value.get("schema")):
        return input_value["schema"]

    schema = input_value.get("database_schema") or input_value.get("schema")
    if not schema or not schema.get("tables"):
        return None

    table_names = [t if isinstance(t, str) else t["name"] for t in schema["tables"]]
    references: Dict[str, Dict[str, str]] = {}

    for relationship in schema.get("relationships") or []:
        parts = relationship.split(".")
        if len(parts) != 2:
            continue
        parent, child = parts
        if not parent or not child or parent not in table_names or child not in table_names:
            continue
        references[f"{child}.{_singular(parent)}_id"] = {"table": parent, "column": f"{_singular(parent)}_id"}

    tables = []
    for table in schema["tables"]:
        name = table if isinstance(table, str) else table["name"]
        columns_raw = [f"{_singular(name)}_id", "name", "created_at"] if isinstance(table, str) else table["columns"]
        columns = []
        for index, column in enumerate(columns_raw):
            entry: Dict[str, Any] = {
                "name": column,
                "type": _infer_column_type(column),
            }
            if index == 0 and re.search(r"(^id$|_id$)", column, re.IGNORECASE):
                entry["primaryKey"] = True
            reference = references.get(f"{name}.{column}")
            if reference:
                entry["references"] = reference
            columns.append(entry)
        tables.append({"name": name, "rowCount": 50, "columns": columns})

    return {
        "domain": schema.get("name") or "synthetic_database",
        "description": input_value.get("agent_role") or f"Synthetic schema for {schema.get('name') or 'database agent'} evals.",
        "tables": tables,
    }


def _write_json(name: str, value: Any) -> str:
    directory = os.path.join(os.getcwd(), ".synthetic-evals", "inputs")
    os.makedirs(directory, exist_ok=True)
    path = os.path.join(directory, name)
    with open(path, "w", encoding="utf-8") as handle:
        handle.write(json.dumps(value, indent=2) + "\n")
    return path


def _read_json(path: str) -> Any:
    with open(os.path.abspath(path), "r", encoding="utf-8") as handle:
        return json.load(handle)


def _stringify_compact(value: Any) -> str:
    if isinstance(value, str):
        return value
    if value is None:
        return ""
    try:
        return json.dumps(value)
    except TypeError:
        return str(value)


def _clean_sql(value: str) -> Optional[str]:
    trimmed = value.strip()
    trimmed = re.sub(r"^```sql\s*", "", trimmed, flags=re.IGNORECASE)
    trimmed = re.sub(r"```$", "", trimmed).strip()
    trimmed = re.sub(r";+\s*$", "", trimmed)
    if not re.match(r"^(select|with)\b", trimmed, re.IGNORECASE):
        return None
    return trimmed


def _maybe_sql(value: Any) -> Optional[str]:
    if isinstance(value, str):
        direct = _clean_sql(value)
        if direct:
            return direct
        fenced = re.search(r"```sql\s*([\s\S]*?)```", value, re.IGNORECASE)
        return _clean_sql(fenced.group(1)) if fenced else None

    if isinstance(value, list):
        for item in value:
            result = _maybe_sql(item)
            if result:
                return result
        return None

    if isinstance(value, dict):
        preferred_keys = ["sql", "query", "statement", "generatedSql", "generated_sql", "executedSql", "executed_sql"]
        for key in preferred_keys:
            result = _maybe_sql(value.get(key))
            if result:
                return result
        for entry in value.values():
            result = _maybe_sql(entry)
            if result:
                return result
        return None

    return None


def _metadata_string(metadata: Dict[str, Any], keys: List[str]) -> Optional[str]:
    for key in keys:
        value = metadata.get(key)
        if isinstance(value, str) and value.strip():
            return value
    return None


def _is_trace_like(value: Any) -> bool:
    return isinstance(value, dict) and isinstance(value.get("steps"), list)


def _trace_to_trajectory_log(trace: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    user_question = _stringify_compact(trace.get("input")).strip()
    if not user_question:
        return None

    sql = None
    for step in trace.get("steps") or []:
        sql = _maybe_sql(step.get("output")) or _maybe_sql(step.get("metadata"))
        if sql:
            break
    if not sql:
        sql = _maybe_sql(trace.get("output"))

    log: Dict[str, Any] = {
        "id": trace.get("id"),
        "timestamp": trace.get("startedAt"),
        "database": _metadata_string(trace.get("metadata") or {}, ["database", "db", "dbId", "datasource", "datasourceId"]),
        "userQuestion": user_question,
        "agentAnswer": _stringify_compact(trace.get("output")),
    }
    if sql:
        log["agentSql"] = sql
    return log


def _normalize_inline_trajectories(content: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    result = []
    for entry in content or []:
        user_question = entry.get("user_question") or ""
        if not user_question.strip():
            continue
        result.append({
            "id": entry.get("id"),
            "timestamp": entry.get("timestamp"),
            "database": entry.get("database"),
            "userQuestion": user_question,
            "agentSql": entry.get("agent_sql"),
            "agentAnswer": entry.get("agent_answer"),
        })
    return result


def _normalize_trace_inputs(traces: Optional[List[Any]]) -> List[Dict[str, Any]]:
    result = []
    for index, entry in enumerate(traces or []):
        if _is_trace_like(entry):
            log = _trace_to_trajectory_log(entry)
        else:
            user_question = entry.get("userQuestion") or entry.get("user_question") or ""
            log = {
                "id": entry.get("id") or f"trace_{index + 1}",
                "timestamp": entry.get("timestamp"),
                "database": entry.get("database"),
                "userQuestion": user_question,
                "agentSql": entry.get("agentSql") or entry.get("agent_sql"),
                "agentAnswer": entry.get("agentAnswer") or entry.get("agent_answer"),
            }
        if log and log.get("userQuestion", "").strip():
            result.append(log)
    return result


def _normalize_inline_goldens(goldens: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    result = []
    for entry in goldens or []:
        input_text = entry.get("question") or ""
        if not input_text.strip():
            continue
        result.append({
            "id": entry["id"],
            "input": input_text,
            "goldenSql": entry.get("expected_sql"),
            "goldenInsight": entry.get("expected_behavior"),
            "difficulty": entry.get("complexity"),
            "expectedBehavior": "answer" if entry.get("expected_sql") else "refuse",
        })
    return result


def _normalize_golden_inputs(goldens: Optional[List[Dict[str, Any]]]) -> List[Dict[str, Any]]:
    result = []
    for entry in goldens or []:
        input_text = entry.get("input") if isinstance(entry.get("input"), str) else entry.get("question")
        input_text = input_text if isinstance(input_text, str) else ""
        if not input_text.strip():
            continue

        golden_sql = entry.get("goldenSql") if isinstance(entry.get("goldenSql"), str) else entry.get("expected_sql")
        golden_insight = entry.get("goldenInsight") if isinstance(entry.get("goldenInsight"), str) else entry.get("expected_behavior")
        difficulty = entry.get("difficulty") if "difficulty" in entry else entry.get("complexity")
        if "expectedBehavior" in entry:
            expected_behavior = entry["expectedBehavior"]
        elif "expected_sql" in entry or "goldenSql" in entry:
            expected_behavior = "answer"
        else:
            expected_behavior = None

        golden: Dict[str, Any] = {"id": entry["id"], "input": input_text}
        if golden_sql is not None:
            golden["goldenSql"] = golden_sql
        if golden_insight is not None:
            golden["goldenInsight"] = golden_insight
        if difficulty is not None:
            golden["difficulty"] = difficulty
        if expected_behavior is not None:
            golden["expectedBehavior"] = expected_behavior
        result.append(golden)
    return result


def _load_trajectory_logs(input_value: Dict[str, Any]) -> List[Dict[str, Any]]:
    direct = _normalize_trace_inputs(input_value.get("traces"))
    fallback = direct if direct else _normalize_inline_trajectories(input_value.get("content"))
    source = input_value.get("trajectory_logs")
    if not source:
        return fallback

    if isinstance(source, str) or source.get("source") == "file":
        path = source if isinstance(source, str) else source["path"]
        try:
            parsed = _read_json(path)
            if isinstance(parsed, list):
                content = parsed
            elif isinstance(parsed, dict) and isinstance(parsed.get("content"), list):
                content = parsed["content"]
            elif isinstance(parsed, dict) and isinstance(parsed.get("trajectory_logs"), list):
                content = parsed["trajectory_logs"]
            elif isinstance(parsed, dict) and isinstance(parsed.get("traces"), list):
                content = parsed["traces"]
            else:
                content = []

            trace_logs = [
                log for log in (
                    _trace_to_trajectory_log(entry) for entry in content if _is_trace_like(entry)
                ) if log is not None
            ]
            if trace_logs:
                return trace_logs

            return _normalize_inline_trajectories([
                {
                    "id": row.get("id"),
                    "timestamp": row.get("timestamp"),
                    "database": row.get("database"),
                    "user_question": row.get("user_question") or row.get("userQuestion") or "",
                    "agent_sql": row.get("agent_sql") or row.get("agentSql"),
                    "agent_answer": row.get("agent_answer") or row.get("agentAnswer"),
                }
                for row in content if isinstance(row, dict)
            ])
        except Exception as exc:  # noqa: BLE001
            print(f"[synthetic-dataset] Could not read trajectory file {path}: {exc}", file=sys.stderr)
            return fallback

    try:
        from ..client import EvalClient as _EvalClient  # local import to avoid unused-at-module-level noise
        from ...tracing.client import QweryTracingClient

        base_url = source.get("baseUrl") or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"
        api_key = source.get("apiKey") or os.environ.get("EVAL_API_KEY")
        if not api_key:
            raise RuntimeError("[synthetic] Missing EVAL_API_KEY for trace-backed dataset creation.")
        client = QweryTracingClient(base_url, api_key)
        traces = client.list_traces(
            limit=source.get("limit") or 50,
            project_id=source.get("projectId") or os.environ.get("EVAL_PROJECT_ID"),
            conversation_id=source.get("conversationId"),
            status=source.get("status") or "completed",
        )
        traces = traces if isinstance(traces, list) else []
        logs = [log for log in (_trace_to_trajectory_log(t) for t in traces) if log is not None]
        return logs if logs else fallback
    except Exception as exc:  # noqa: BLE001
        print(f"[synthetic-dataset] Could not pull backend traces: {exc}", file=sys.stderr)
        return fallback


def _load_goldens(input_value: Dict[str, Any]) -> List[Dict[str, Any]]:
    direct = _normalize_golden_inputs(input_value.get("goldens"))
    fallback = direct if direct else _normalize_inline_goldens(input_value.get("existing_goldens"))
    source = input_value.get("source_goldens")
    if not source:
        return fallback

    if isinstance(source, str) or source.get("source") == "file":
        path = source if isinstance(source, str) else source["path"]
        try:
            parsed = _read_json(path)
            if isinstance(parsed, list):
                raw = parsed
            elif isinstance(parsed, dict) and isinstance(parsed.get("existing_goldens"), list):
                raw = parsed["existing_goldens"]
            elif isinstance(parsed, dict) and isinstance(parsed.get("goldens"), list):
                raw = parsed["goldens"]
            elif isinstance(parsed, dict) and isinstance(parsed.get("cases"), list):
                raw = parsed["cases"]
            elif isinstance(parsed, dict) and isinstance(parsed.get("examples"), list):
                raw = parsed["examples"]
            else:
                raw = []

            filtered = []
            for entry in raw:
                if not isinstance(entry, dict):
                    continue
                if isinstance(source, dict) and source.get("datasetId"):
                    if entry.get("datasetId") != source["datasetId"]:
                        continue
                filtered.append(entry)

            normalized = []
            for entry in filtered:
                golden_output = entry.get("goldenOutput")
                expected_sql = entry.get("expected_sql") or entry.get("goldenSql")
                if not expected_sql and isinstance(golden_output, str) and re.match(r"^(select|with)\b", golden_output.strip(), re.IGNORECASE):
                    expected_sql = golden_output
                expected_behavior = entry.get("expected_behavior") or entry.get("goldenInsight")
                if not expected_behavior and isinstance(golden_output, str) and not re.match(r"^(select|with)\b", golden_output.strip(), re.IGNORECASE):
                    expected_behavior = golden_output
                normalized.append({
                    "id": entry.get("id") or "golden",
                    "question": entry.get("question") or entry.get("input") or "",
                    "expected_sql": expected_sql,
                    "expected_behavior": expected_behavior,
                    "complexity": entry.get("complexity"),
                })
            return _normalize_inline_goldens(normalized)
        except Exception as exc:  # noqa: BLE001
            print(f"[synthetic-dataset] Could not read goldens file {path}: {exc}", file=sys.stderr)
            return fallback

    try:
        base_url = source.get("baseUrl") or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097"
        client = EvalClient(base_url)
        dataset_id = source.get("datasetId")
        if not dataset_id and source.get("datasetName"):
            datasets = client.list_datasets(source.get("projectId") or os.environ.get("EVAL_PROJECT_ID"))
            match = next((d for d in datasets if d.get("name") == source["datasetName"]), None)
            dataset_id = match.get("id") if match else None
        if not dataset_id:
            return fallback

        content = client.get_dataset_content({
            "datasetId": dataset_id,
            "version": source.get("version"),
            "versionId": source.get("versionId"),
            "versionLabel": source.get("versionLabel"),
        })
        goldens = []
        for index, row in enumerate(content.get("rows") or []):
            metadata = row.get("metadata") or {}
            golden_id = metadata.get("caseId") if isinstance(metadata.get("caseId"), str) else (row.get("id") or f"golden_{index + 1}")
            goldens.append({
                "id": golden_id,
                "input": row.get("input"),
                "goldenSql": row.get("groundTruth"),
                "goldenInsight": metadata.get("goldenInsight") if isinstance(metadata.get("goldenInsight"), str) else None,
                "difficulty": metadata.get("difficulty") if isinstance(metadata.get("difficulty"), str) else None,
                "expectedBehavior": "answer" if row.get("groundTruth") else "refuse",
            })
        return goldens if goldens else fallback
    except Exception as exc:  # noqa: BLE001
        print(f"[synthetic-dataset] Could not pull backend goldens: {exc}", file=sys.stderr)
        return fallback


def _generate_cases(input_value: Dict[str, Any]) -> Dict[str, Any]:
    schema = _to_schema(input_value)
    trajectories = _load_trajectory_logs(input_value)
    goldens = _load_goldens(input_value)
    method = input_value["method"]

    schema_path = _write_json(f"{method}.schema.json", schema) if schema else None

    capabilities = input_value.get("sql_capabilities")
    if capabilities is None and input_value.get("tools"):
        capabilities = [
            {
                "pattern_name": tool.get("pattern_name") or tool.get("patternName") or "",
                "complexity": tool.get("complexity"),
                "examples": tool.get("examples"),
            }
            for tool in input_value["tools"]
        ]
    capabilities_path = _write_json(f"{method}.capabilities.json", {"sql_capabilities": capabilities}) if capabilities else None
    trajectory_path = _write_json(f"{method}.trajectory.json", {"content": trajectories}) if trajectories else None
    goldens_path = _write_json(f"{method}.goldens.json", {"existing_goldens": goldens}) if goldens else None

    base_domain = schema.get("domain") if schema else "synthetic_database"
    method_domain = f"{base_domain}_{input_value.get('turnType') or 'single-turn'}_{method}"
    result = generate_synthetic_dataset({
        "domain": method_domain,
        "outputRoot": os.path.abspath(input_value.get("outputRoot") or os.path.join(os.getcwd(), ".synthetic-evals", "generated")),
        "method": method,
        "schemaPath": schema_path,
        "capabilitiesPath": capabilities_path,
        "trajectoryPath": trajectory_path,
        "goldensPath": goldens_path,
        "llm": input_value.get("llm"),
    })

    return {"cases": result["dataset"]["cases"], "datasetName": result["dataset"]["domain"]}


def _to_rows(input_value: Dict[str, Any], cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    rows = []
    for case_item in cases:
        source = case_item.get("source") or {}
        rows.append({
            "id": case_item["id"],
            "input": case_item["input"],
            "groundTruth": case_item["goldenInsight"] if case_item["expectedBehavior"] == "refuse" else case_item["goldenSql"],
            "metadata": {
                "sourceType": "synthetic",
                "method": input_value["method"],
                "difficulty": case_item["difficulty"],
                "expectedBehavior": case_item["expectedBehavior"],
                "goldenSql": case_item["goldenSql"],
                "goldenInsight": case_item["goldenInsight"],
                "sourceIds": source.get("sourceIds") or [],
                "strategies": source.get("strategies") or [],
                "requiredPattern": source.get("requiredPattern"),
                "constraints": input_value.get("constraints") or [],
            },
        })
    return rows


def _fallback_conversations(input_value: Dict[str, Any], cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    conversations = []
    for case_item in cases[:8]:
        source = case_item.get("source") or {}
        conversations.append({
            "turns": [
                {"input": case_item["input"], "groundTruth": case_item["goldenSql"] or case_item["goldenInsight"]},
                {
                    "input": "Now make the request more specific and preserve the previous intent.",
                    "groundTruth": case_item["goldenInsight"] or "The assistant should preserve context and refine the generated SQL safely.",
                },
            ],
            "metadata": {
                "caseId": case_item["id"],
                "sourceType": "synthetic",
                "method": input_value["method"],
                "sourceIds": source.get("sourceIds") or [],
                "strategies": source.get("strategies") or [],
                "requiredPattern": source.get("requiredPattern"),
            },
        })
    return conversations


def _generate_conversations_with_llm(input_value: Dict[str, Any], cases: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    config = resolve_synthetic_llm_config(input_value.get("llm"))

    payload = request_json_from_llm(
        config=config,
        system_prompt=(
            "You generate multi-turn database-agent eval conversations from synthetic single-turn "
            "NL-to-SQL cases. Return strict JSON only."
        ),
        user_prompt=(
            f"Generation method: {input_value['method']}\n"
            f"Cases:\n{json.dumps(cases[:12], indent=2)}\n\n"
            "Create concise multi-turn conversations. Each conversation should have 2-4 turns.\n"
            "The first turn may establish the analytical task or context. Later turns must be real "
            "follow-ups, refinements, clarifications, or corrections that depend on previous turns.\n"
            "Each turn requires input and groundTruth. Ground truth can be SQL for answerable turns "
            "or a clarification/refusal sentence for ambiguous turns.\n"
            'Return JSON {"conversations":[{"id":"...","turns":[{"input":"...","groundTruth":"..."}],'
            '"metadata":{...}}]}.'
        ),
        fallback=lambda: {"conversations": _fallback_conversations(input_value, cases)},
    )

    raw = payload.get("conversations") if isinstance(payload, dict) and isinstance(payload.get("conversations"), list) else []
    mapped = []
    for entry in raw:
        if not isinstance(entry, dict):
            continue
        turns = []
        for turn in entry.get("turns") or []:
            if not isinstance(turn, dict):
                continue
            turn_input = turn["input"].strip() if isinstance(turn.get("input"), str) else ""
            ground_truth = turn.get("groundTruth") if isinstance(turn.get("groundTruth"), str) else turn.get("ground_truth")
            ground_truth = ground_truth.strip() if isinstance(ground_truth, str) else ""
            if turn_input and ground_truth:
                turns.append({"input": turn_input, "groundTruth": ground_truth})
        if not turns:
            continue
        metadata = entry.get("metadata") if isinstance(entry.get("metadata"), dict) else {}
        mapped.append({
            "turns": turns,
            "metadata": {**metadata, "caseId": entry.get("id"), "sourceType": "synthetic", "method": input_value["method"]},
        })

    return mapped if mapped else _fallback_conversations(input_value, cases)


def _build_single_turn_output(input_value: Dict[str, Any]) -> Dict[str, Any]:
    generated = _generate_cases({**input_value, "turnType": "single-turn"})
    rows = _to_rows(input_value, generated["cases"])
    return {
        "datasetName": input_value.get("datasetName") or f"synthetic-single-turn-{input_value['method']}",
        "cases": generated["cases"],
        "rows": rows,
    }


def create_synthetic_single_turn_dataset_from_input(input_value: Dict[str, Any]) -> None:
    output = _build_single_turn_output(input_value)
    dataset = create_dataset(
        output["rows"],
        output["datasetName"],
        base_url=input_value.get("baseUrl"),
        projectId=input_value.get("projectId"),
        description=input_value.get("description") or f"LLM-generated synthetic single-turn dataset using {input_value['method']}.",
        sourceType="synthetic",
        sourceMetadata={"method": input_value["method"], "turnType": "single-turn"},
        versionLabel=input_value["method"],
        versionMetadata={"method": input_value["method"]},
    )
    print(f"  created {len(output['rows'])} generated single-turn row(s) -> {dataset.get('name')}")


def _build_multi_turn_output(input_value: Dict[str, Any]) -> Dict[str, Any]:
    generated = _generate_cases({**input_value, "turnType": "multi-turn"})
    conversations = _generate_conversations_with_llm(input_value, generated["cases"])
    return {
        "datasetName": input_value.get("datasetName") or f"synthetic-multi-turn-{input_value['method']}",
        "cases": generated["cases"],
        "conversations": conversations,
    }


def create_synthetic_multi_turn_dataset_from_input(input_value: Dict[str, Any]) -> None:
    output = _build_multi_turn_output(input_value)
    client = EvalClient(input_value.get("baseUrl") or os.environ.get("EVAL_BASE_URL") or "http://localhost:4097")
    dataset_name = output["datasetName"]
    dataset_id = client.find_or_create_conversation_dataset(
        dataset_name,
        input_value.get("description") or f"LLM-generated synthetic multi-turn dataset using {input_value['method']}.",
        input_value.get("projectId") or os.environ.get("EVAL_PROJECT_ID"),
        "synthetic",
        {"method": input_value["method"], "turnType": "multi-turn"},
    )
    client.add_conversation_rows_to_dataset({
        "datasetId": dataset_id,
        "versionLabel": input_value["method"],
        "versionMetadata": {"method": input_value["method"]},
        "rows": output["conversations"],
    })
    print(f"  created {len(output['conversations'])} generated multi-turn row(s) -> {dataset_name}")
