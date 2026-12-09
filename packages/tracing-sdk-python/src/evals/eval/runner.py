from __future__ import annotations

import concurrent.futures
import json
import math
import os
import re
import time
from typing import Any, Callable, Dict, List, Optional

from .client import EvalClient


def _ground_truth(case: Dict[str, Any]) -> str:
    value = str(case.get("groundTruth") or "").strip()
    if not value:
        raise ValueError(f"[eval_suite] Case \"{case.get('id')}\" is missing groundTruth")
    return value


def _extract_sql_from_text(text: str) -> str:
    if not text:
        return text

    trimmed = text.strip()

    def clean_sql(sql: str) -> str:
        sql = sql.replace("\\n", "\n").replace("\\t", "\t")
        sql = re.sub(r"[ \t]+$", "", sql, flags=re.MULTILINE)
        return sql.strip()

    def parse_sql_from_json(value: str) -> Optional[str]:
        try:
            parsed = json.loads(value)
        except (json.JSONDecodeError, TypeError):
            return None
        if not isinstance(parsed, dict):
            return None
        for key in ("query", "sql", "sql_query"):
            candidate = parsed.get(key)
            if isinstance(candidate, str) and re.match(
                r"^\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b", candidate, re.IGNORECASE
            ):
                return clean_sql(candidate)
        text_field = parsed.get("text")
        if isinstance(text_field, str):
            nested = _extract_sql_from_text(text_field)
            if nested and nested != text_field:
                return clean_sql(nested)
        return None

    direct_json = parse_sql_from_json(trimmed)
    if direct_json:
        return direct_json

    first_obj = trimmed.find("{")
    last_obj = trimmed.rfind("}")
    if first_obj != -1 and last_obj > first_obj:
        embedded_json = parse_sql_from_json(trimmed[first_obj : last_obj + 1])
        if embedded_json:
            return embedded_json

    fenced_match = re.search(r"```(?:sql)?\s*([\s\S]*?)\s*```", trimmed, re.IGNORECASE)
    if fenced_match and fenced_match.group(1):
        return clean_sql(fenced_match.group(1))

    for inline_match in re.finditer(r"`([^`]+)`", trimmed):
        content = (inline_match.group(1) or "").strip()
        if re.match(r"^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b", content, re.IGNORECASE):
            return clean_sql(content)

    keyword_match = re.search(r"\b(SELECT|WITH|INSERT|UPDATE|DELETE)\b", trimmed, re.IGNORECASE)
    if keyword_match:
        tail = trimmed[keyword_match.start() :]
        cut_match = re.search(
            r'(?:```|\n\s*\{\s*"|"\s*,\s*"(?:description|datasource|results|rows)"\s*:)',
            tail,
            re.IGNORECASE,
        )
        return clean_sql(tail if not cut_match else tail[: cut_match.start()])

    return trimmed


def _is_sql_like(dataset_name: str, input_value: str, ground_truth: str) -> bool:
    return (
        dataset_name.startswith("sql-")
        or "bird" in dataset_name
        or re.search(r"\b(sql|query)\b", input_value, re.IGNORECASE) is not None
        or re.match(r"\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b", ground_truth, re.IGNORECASE) is not None
    )


def _agent_text(output: Any) -> str:
    if isinstance(output, str):
        return output
    try:
        return json.dumps(output, separators=(",", ":"))
    except TypeError:
        return str(output)


def _parse_structured_agent_output(output: str) -> Optional[Dict[str, Any]]:
    trimmed = output.strip()
    if not trimmed.startswith("{") or not trimmed.endswith("}"):
        return None
    try:
        parsed = json.loads(trimmed)
    except json.JSONDecodeError:
        return None
    if not isinstance(parsed, dict):
        return None

    def first_str(*keys: str) -> Optional[str]:
        for key in keys:
            value = parsed.get(key)
            if isinstance(value, str):
                return value
        return None

    answer = first_str("answer", "output", "text")
    generated_sql = first_str("generatedSql", "sql", "query")

    sql_execution_time_ms = parsed.get("sqlExecutionTimeMs")
    if not isinstance(sql_execution_time_ms, (int, float)) or isinstance(sql_execution_time_ms, bool):
        sql_execution_time_ms = None

    usage_raw = parsed.get("usage")
    usage: Optional[Dict[str, Any]] = None
    if isinstance(usage_raw, dict):
        usage = {}
        for key in ("inputTokens", "outputTokens", "totalTokens", "costInCredits"):
            value = usage_raw.get(key)
            if isinstance(value, (int, float)) and not isinstance(value, bool):
                usage[key] = value
        if isinstance(usage_raw.get("model"), str):
            usage["model"] = usage_raw["model"]

    tool_calls_raw = parsed.get("toolCalls")
    tool_calls: Optional[List[Dict[str, Any]]] = None
    if isinstance(tool_calls_raw, list):
        collected = []
        for item in tool_calls_raw:
            if not isinstance(item, dict):
                continue
            entry: Dict[str, Any] = {}
            if isinstance(item.get("tool"), str):
                entry["tool"] = item["tool"]
            if isinstance(item.get("name"), str):
                entry["name"] = item["name"]
            if item.get("arguments") is not None:
                entry["arguments"] = item["arguments"]
            if isinstance(item.get("query"), str):
                entry["query"] = item["query"]
            collected.append(entry)
        tool_calls = collected if collected else None

    if not answer and not generated_sql and not usage and sql_execution_time_ms is None and not tool_calls:
        return None

    result: Dict[str, Any] = {
        "answer": answer,
        "generatedSql": generated_sql,
        "sql": generated_sql,
        "query": generated_sql,
    }
    if sql_execution_time_ms is not None:
        result["sqlExecutionTimeMs"] = sql_execution_time_ms
    if tool_calls:
        result["toolCalls"] = tool_calls
    if usage:
        result["usage"] = usage
    return result


def _build_custom_metric_output(structured_output: Optional[Dict[str, Any]], raw_output: str) -> str:
    if not structured_output:
        return raw_output
    chunks = [
        structured_output["answer"].strip()
        if isinstance(structured_output.get("answer"), str)
        else "",
        structured_output["generatedSql"].strip()
        if isinstance(structured_output.get("generatedSql"), str)
        else "",
    ]
    chunks = [chunk for chunk in chunks if chunk]
    return "\n\n".join(chunks) if chunks else raw_output


def _normalize_actual_tools(tool_calls: Optional[List[Dict[str, Any]]]) -> Optional[List[Any]]:
    if not tool_calls:
        return None
    normalized: List[Any] = []
    for tool_call in tool_calls:
        name = (
            tool_call.get("tool")
            if isinstance(tool_call.get("tool"), str)
            else (tool_call.get("name") if isinstance(tool_call.get("name"), str) else "")
        )
        if not name:
            continue
        if tool_call.get("arguments") is not None:
            arguments = tool_call["arguments"]
        elif isinstance(tool_call.get("query"), str) and tool_call["query"].strip():
            arguments = {"query": tool_call["query"]}
        else:
            arguments = None
        normalized.append({"name": name, "arguments": arguments} if arguments is not None else name)
    return normalized if normalized else None


def _normalize_token_usage(usage: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    if not usage:
        return None

    def as_number(value: Any) -> Optional[float]:
        return value if isinstance(value, (int, float)) and not isinstance(value, bool) else None

    input_tokens = as_number(usage.get("inputTokens")) or 0
    output_tokens = as_number(usage.get("outputTokens")) or 0
    total_tokens = as_number(usage.get("totalTokens"))
    if total_tokens is None:
        total_tokens = input_tokens + output_tokens

    if not (input_tokens > 0 or output_tokens > 0 or total_tokens > 0):
        return None

    result: Dict[str, Any] = {
        "inputTokens": input_tokens,
        "outputTokens": output_tokens,
        "totalTokens": total_tokens,
    }
    cost = as_number(usage.get("costInCredits"))
    if cost is not None:
        result["costInCredits"] = cost
    return result


def _build_experiment_benchmark_meta(suite_name: str, benchmark_meta: Optional[Dict[str, Any]]) -> Optional[Dict[str, Any]]:
    experiment_id = (os.environ.get("EXPERIMENT_ID") or "").strip()
    experiment_run_id = (os.environ.get("EXPERIMENT_RUN_ID") or "").strip()
    variant_id = (os.environ.get("VARIANT_ID") or "").strip()
    git_sha = (os.environ.get("GIT_SHA") or "").strip()

    if not (experiment_id or experiment_run_id or variant_id or git_sha):
        return benchmark_meta

    merged: Dict[str, Any] = {"benchmarkId": (benchmark_meta or {}).get("benchmarkId") or suite_name}
    merged.update(benchmark_meta or {})
    merged["experimentId"] = experiment_id or None
    merged["experimentRunId"] = experiment_run_id or None
    merged["variantId"] = variant_id or None
    merged["gitSha"] = git_sha or None
    return merged


def _parse_concurrency(explicit: Any, env_value: Optional[str], fallback: int = 2) -> int:
    try:
        if explicit is not None:
            value = float(explicit)
            if value > 0:
                return max(1, int(value))
    except (TypeError, ValueError):
        pass
    try:
        if env_value:
            value = float(env_value)
            if value > 0:
                return max(1, int(value))
    except (TypeError, ValueError):
        pass
    return fallback


def _map_with_concurrency(items: List[Any], concurrency: int, worker: Callable[[Any, int], Any]) -> List[Any]:
    if not items:
        return []
    safe_concurrency = max(1, min(concurrency, len(items)))
    results: List[Any] = [None] * len(items)
    if safe_concurrency == 1:
        for index, item in enumerate(items):
            results[index] = worker(item, index)
        return results
    with concurrent.futures.ThreadPoolExecutor(max_workers=safe_concurrency) as executor:
        future_to_index = {executor.submit(worker, item, index): index for index, item in enumerate(items)}
        for future in concurrent.futures.as_completed(future_to_index):
            index = future_to_index[future]
            results[index] = future.result()
    return results


def _resolve_evidence(resolver: Any, generated_output: str, input_value: Any) -> Any:
    if resolver is None:
        return None
    if callable(resolver):
        return resolver(generated_output, input_value)
    return resolver


def _print_summary(result: Dict[str, Any]) -> None:
    summary = result["summary"]
    print("")
    print(f"  Summary  {summary['passed']}/{summary['total']} passed - avg score {summary['avgScore']:.3f}")
    token_usage = summary.get("tokenUsage")
    if token_usage:
        cost = f" - cost={token_usage['costInCredits']:.6f}" if "costInCredits" in token_usage else ""
        print(
            f"  Tokens -> in={token_usage['inputTokens']}, out={token_usage['outputTokens']}, "
            f"total={token_usage['totalTokens']}{cost}"
        )
    sql_execution = summary.get("sqlExecution")
    if sql_execution:
        print(
            f"  SQL timing -> total={sql_execution['totalMs']:.2f}ms, "
            f"avg={sql_execution['averageMs']:.2f}ms, cases={sql_execution['casesWithSqlTiming']}"
        )
    print(f"  Results -> {'run ' + result['runId'] if result.get('runId') else 'n/a'}")
    print("")


def eval_suite(suite_name: str, options: Dict[str, Any]) -> Dict[str, Any]:
    base_url = options.get("baseUrl") or options.get("base_url") or "http://localhost:4097"
    dataset_name = options["datasetName"] if "datasetName" in options else options["dataset_name"]
    project_id = options.get("projectId") or options.get("project_id") or os.environ.get("EVAL_PROJECT_ID")
    datasource_id = (
        options.get("datasourceId")
        or options.get("datasource_id")
        or (os.environ.get("EVAL_DATASOURCE_ID") or "").strip()
        or None
    )
    agent_version = options.get("agentVersion") or options.get("agent_version") or os.environ.get("AGENT_VERSION") or "1.0.0"
    metrics = options.get("metrics") or {"overall": ["string_similarity"]}
    all_cases = list(options.get("cases") or [])
    benchmark_meta = options.get("benchmarkMeta") or options.get("benchmark_meta")
    source_command = options.get("sourceCommand") or options.get("source_command")
    max_case_concurrency = _parse_concurrency(
        options.get("caseConcurrency") or options.get("case_concurrency"),
        os.environ.get("EVAL_CASE_CONCURRENCY"),
        1,
    )

    scoped_raw = os.environ.get("EVAL_CASE_IDS")
    scoped_case_ids = [item.strip() for item in scoped_raw.split(",") if item.strip()] if scoped_raw else None
    cases = [case for case in all_cases if case.get("id") in scoped_case_ids] if scoped_case_ids else all_cases
    if scoped_case_ids and not cases:
        raise ValueError(
            f"[eval_suite] EVAL_CASE_IDS matched none of this suite's cases: {', '.join(scoped_case_ids)}"
        )
    target_run_id = (os.environ.get("EVAL_RUN_ID") or "").strip() or None

    client = EvalClient(base_url)

    dataset_id = client.find_or_create_dataset(dataset_name, f"Created by eval_suite: {suite_name}", project_id)
    example_ids = client.upload_examples(dataset_id, [
        {
            "input": case.get("input"),
            "groundTruth": _ground_truth(case),
            "metadata": {
                "caseId": case.get("id"),
                **(case.get("metadata") or {}),
                **({"datasourceId": datasource_id} if datasource_id else {}),
            },
        }
        for case in cases
    ])

    effective_benchmark_meta = _build_experiment_benchmark_meta(suite_name, benchmark_meta)
    if target_run_id:
        run_id = target_run_id
    elif effective_benchmark_meta:
        run_id = client.start_benchmark_run({
            "datasetId": dataset_id,
            "agentVersion": agent_version,
            "metrics": metrics,
            "benchmarkMeta": effective_benchmark_meta,
            **({"sourceCommand": source_command} if source_command else {}),
        })
    else:
        run_id = client.start_run({
            "datasetId": dataset_id,
            "agentVersion": agent_version,
            "metrics": metrics,
            **({"sourceCommand": source_command} if source_command else {}),
        })

    def run_agent(case: Dict[str, Any], _index: int) -> Dict[str, Any]:
        started = time.perf_counter()
        try:
            output = case["agent"](case.get("input"))
            return {"ok": True, "output": _agent_text(output), "durationMs": int((time.perf_counter() - started) * 1000)}
        except Exception as exc:  # noqa: BLE001
            return {"ok": False, "error": str(exc), "durationMs": int((time.perf_counter() - started) * 1000)}

    agent_outputs = _map_with_concurrency(cases, max_case_concurrency, run_agent)

    inline_outputs: List[Dict[str, Any]] = []
    for index, case in enumerate(cases):
        agent_result = agent_outputs[index]
        example_id = example_ids[index]
        ground_truth = _ground_truth(case)

        if not agent_result["ok"]:
            inline_outputs.append({"exampleId": example_id, "generatedOutput": "", "customMetrics": []})
            continue

        structured_output = _parse_structured_agent_output(agent_result["output"])
        custom_metric_output = _build_custom_metric_output(structured_output, agent_result["output"])
        custom_scores = []
        for metric in case.get("customMetrics") or case.get("custom_metrics") or []:
            try:
                raw = metric["fn"](custom_metric_output, ground_truth)
                score_value = raw if isinstance(raw, (int, float)) else (raw.get("score") if isinstance(raw, dict) else 0) or 0
                score = max(0.0, min(1.0, float(score_value)))
                detail = None if isinstance(raw, (int, float)) else (raw.get("detail") if isinstance(raw, dict) else None)
                entry = {"name": metric.get("name"), "score": score, "passed": score >= 0.8}
                if detail:
                    entry["detail"] = detail
                custom_scores.append(entry)
            except Exception:  # noqa: BLE001
                custom_scores.append({"name": metric.get("name"), "score": 0, "passed": False, "detail": "metric fn threw"})

        is_sql_case = _is_sql_like(dataset_name, str(case.get("input")), ground_truth)
        answer_for_display = structured_output.get("answer") if structured_output else None
        answer_for_display = answer_for_display if answer_for_display is not None else agent_result["output"]
        sql_source = structured_output.get("generatedSql") if structured_output else None
        sql_source = sql_source if sql_source is not None else agent_result["output"]
        final_output = _extract_sql_from_text(sql_source) if is_sql_case else answer_for_display
        trace = _resolve_evidence(case.get("trace"), agent_result["output"], case.get("input"))
        session = _resolve_evidence(case.get("session"), agent_result["output"], case.get("input"))
        actual_tools = _normalize_actual_tools(structured_output.get("toolCalls") if structured_output else None)
        token_usage = _normalize_token_usage(structured_output.get("usage") if structured_output else None)

        entry = {
            "exampleId": example_id,
            "generatedOutput": final_output,
            "durationMs": agent_result["durationMs"],
            "metadata": {"caseId": case.get("id"), **(case.get("metadata") or {})},
            "customMetrics": custom_scores,
        }
        if token_usage:
            entry["tokenUsage"] = token_usage
            if "costInCredits" in token_usage:
                entry["costUsd"] = token_usage["costInCredits"]
        if structured_output and isinstance(structured_output.get("sqlExecutionTimeMs"), (int, float)):
            entry["sqlExecutionTimeMs"] = structured_output["sqlExecutionTimeMs"]
        if actual_tools:
            entry["actualTools"] = actual_tools
        if trace is not None:
            entry["trace"] = trace
        if session is not None:
            entry["session"] = session
        inline_outputs.append(entry)

    inline_result = client.execute_inline(run_id, inline_outputs)
    server_results = list(inline_result.get("results") or [])

    results = []
    for index, case in enumerate(cases):
        agent_result = agent_outputs[index]
        ground_truth = _ground_truth(case)

        if not agent_result["ok"]:
            result = {
                "id": case.get("id"),
                "input": case.get("input"),
                "generatedOutput": "",
                "groundTruth": ground_truth,
                "metrics": [],
                "score": 0,
                "passed": False,
                "durationMs": agent_result["durationMs"],
                "error": agent_result["error"],
            }
            results.append(result)
            continue

        server = server_results[index] if index < len(server_results) else {}
        metrics_out = [
            {"name": metric.get("name") or metric.get("metric") or "(unknown)", **metric}
            for metric in server.get("metrics", [])
        ]
        composite = next((m for m in metrics_out if m.get("name") == "bird_final_composite_score"), None)
        score = composite["score"] if composite else float(server.get("score") or 0)
        passed = (composite["score"] >= 0.8) if composite else bool(server.get("passed"))
        server_generated_output = server.get("generatedOutput") or ""
        server_ground_truth = server.get("groundTruth") or ground_truth

        is_sql_case = _is_sql_like(dataset_name, str(case.get("input")), ground_truth)
        structured_output = _parse_structured_agent_output(agent_result["output"])
        answer_for_display = structured_output.get("answer") if structured_output else None
        answer_for_display = answer_for_display if answer_for_display is not None else agent_result["output"]
        sql_source = structured_output.get("generatedSql") if structured_output else None
        sql_source = sql_source if sql_source is not None else agent_result["output"]
        extracted_sql = _extract_sql_from_text(sql_source) if is_sql_case else None
        generated_output = answer_for_display
        token_usage = _normalize_token_usage(structured_output.get("usage") if structured_output else None)
        actual_tools = server.get("actualTools") or _normalize_actual_tools(
            structured_output.get("toolCalls") if structured_output else None
        )

        extracted_output = None
        if is_sql_case and extracted_sql and extracted_sql != generated_output:
            extracted_output = extracted_sql
        elif is_sql_case and server_generated_output and server_generated_output != generated_output:
            extracted_output = server_generated_output

        result = {
            "id": case.get("id"),
            "input": case.get("input"),
            "generatedOutput": generated_output,
            "rawOutput": agent_result["output"],
            "extractedOutput": extracted_output,
            "groundTruth": server_ground_truth,
            "metrics": metrics_out,
            "score": score,
            "passed": passed,
            "durationMs": agent_result["durationMs"],
        }
        if actual_tools:
            result["actualTools"] = actual_tools
        if token_usage:
            result["tokenUsage"] = token_usage
        if structured_output and isinstance(structured_output.get("sqlExecutionTimeMs"), (int, float)):
            result["sqlExecutionTimeMs"] = structured_output["sqlExecutionTimeMs"]
        results.append(result)

    token_totals = {"inputTokens": 0, "outputTokens": 0, "totalTokens": 0, "costInCredits": 0.0}
    for result in results:
        usage = result.get("tokenUsage")
        if not usage:
            continue
        token_totals["inputTokens"] += usage["inputTokens"]
        token_totals["outputTokens"] += usage["outputTokens"]
        token_totals["totalTokens"] += usage["totalTokens"]
        token_totals["costInCredits"] += usage.get("costInCredits") or 0
    has_token_usage = token_totals["inputTokens"] > 0 or token_totals["outputTokens"] > 0 or token_totals["totalTokens"] > 0

    sql_times = [r["sqlExecutionTimeMs"] for r in results if isinstance(r.get("sqlExecutionTimeMs"), (int, float))]
    sql_execution_summary = (
        {
            "totalMs": sum(sql_times),
            "averageMs": sum(sql_times) / len(sql_times),
            "casesWithSqlTiming": len(sql_times),
        }
        if sql_times
        else None
    )

    total = len(results)
    summary = {
        "total": total,
        "passed": sum(1 for r in results if r["passed"]),
        "failed": sum(1 for r in results if not r["passed"]),
        "avgScore": sum(float(r["score"]) for r in results) / total if total else 0,
    }
    if has_token_usage:
        summary["tokenUsage"] = {
            "inputTokens": token_totals["inputTokens"],
            "outputTokens": token_totals["outputTokens"],
            "totalTokens": token_totals["totalTokens"],
            **({"costInCredits": token_totals["costInCredits"]} if token_totals["costInCredits"] > 0 else {}),
        }
    if sql_execution_summary:
        summary["sqlExecution"] = sql_execution_summary

    final_result = {"datasetId": dataset_id, "runId": run_id, "results": results, "summary": summary}
    _print_summary(final_result)
    return final_result


def _clamp01(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    if not math.isfinite(number):
        return 0.0
    return max(0.0, min(1.0, number))


def _metric_to_score(metric: Dict[str, Any], fallback_category: str) -> Dict[str, Any]:
    result = {
        "name": metric.get("name") or metric.get("metric") or "(unknown)",
        "category": metric.get("category") or fallback_category,
        "score": metric.get("score"),
        "passed": metric.get("passed"),
    }
    if metric.get("detail") is not None:
        result["detail"] = metric["detail"]
    return result


def _run_conversation_case(case: Dict[str, Any], example_id: str) -> Dict[str, Any]:
    history: List[Dict[str, Any]] = []
    transcript: List[Dict[str, Any]] = []
    turns: List[Dict[str, Any]] = []
    error: Optional[str] = None
    state: Dict[str, Any] = dict(case.get("initialState") or case.get("initial_state") or {})
    stop_reason: Optional[str] = None

    for turn in case.get("turns") or []:
        user_input = str(turn.get("input") or "").strip()
        if not user_input:
            raise ValueError("[eval_conversation] Turn is missing input")
        turn_ground_truth = turn.get("groundTruth")
        started = time.perf_counter()
        try:
            agent: Callable[..., Any] = case["agent"]
            raw_response = agent(history, user_input, state)
            response = {"output": raw_response} if isinstance(raw_response, str) else dict(raw_response or {})
            generated_output = response.get("output")
            duration_ms = int((time.perf_counter() - started) * 1000)
            trace = _resolve_evidence(turn.get("trace"), generated_output, user_input)
            state_before = dict(state)
            state_after = dict(response["state"]) if response.get("state") else dict(state_before)

            turn_custom_metrics = []
            for cm in case.get("customTurnMetrics") or case.get("custom_turn_metrics") or []:
                try:
                    raw = cm["fn"](generated_output, turn_ground_truth, history)
                    score = _clamp01(raw)
                    turn_custom_metrics.append({"name": cm.get("name"), "score": score, "passed": score >= 0.8})
                except Exception:  # noqa: BLE001
                    turn_custom_metrics.append({
                        "name": cm.get("name"),
                        "score": 0,
                        "passed": False,
                        "detail": "metric fn threw",
                    })

            tool_calls = response.get("toolCalls") or response.get("tool_calls") or []
            explicit_messages = response.get("messages")
            if explicit_messages:
                turn_messages = list(explicit_messages)
            else:
                turn_messages = [
                    {"role": "user", "content": user_input},
                    {"role": "assistant", "content": generated_output},
                ]
                for tool_call in tool_calls:
                    content = tool_call.get("error")
                    if content is None:
                        payload = tool_call["result"] if tool_call.get("result") is not None else tool_call.get("arguments")
                        content = json.dumps(payload) if payload is not None else "null"
                    turn_messages.append({"role": "tool", "name": tool_call.get("name"), "content": content})

            history.extend(turn_messages)
            transcript.extend(turn_messages)

            goal_progress = response.get("goalProgress")
            if goal_progress is None:
                goal_progress = response.get("goal_progress")

            turn_entry: Dict[str, Any] = {
                "generatedOutput": generated_output,
                "durationMs": duration_ms,
                "customMetrics": turn_custom_metrics,
                "messages": turn_messages,
                "toolCalls": tool_calls or None,
                "stateBefore": state_before,
                "stateAfter": state_after,
                "goalProgress": goal_progress,
            }
            if trace is not None:
                turn_entry["trace"] = trace
            turns.append(turn_entry)
            state = state_after

            if (case.get("stopWhenGoalReached") or case.get("stop_when_goal_reached")) and goal_progress == 1:
                stop_reason = "goal_reached"
                break
        except Exception as exc:  # noqa: BLE001
            error = str(exc)
            stop_reason = "agent_error"
            turns.append({
                "generatedOutput": "",
                "durationMs": int((time.perf_counter() - started) * 1000),
                "customMetrics": [],
            })
            break

    custom_conversation_metrics = []
    for cm in case.get("customConversationMetrics") or case.get("custom_conversation_metrics") or []:
        try:
            raw = cm["fn"](transcript)
            score = _clamp01(raw)
            custom_conversation_metrics.append({
                "name": cm.get("name"),
                "category": "custom",
                "score": score,
                "passed": score >= 0.8,
            })
        except Exception:  # noqa: BLE001
            custom_conversation_metrics.append({
                "name": cm.get("name"),
                "category": "custom",
                "score": 0,
                "passed": False,
                "detail": "metric fn threw",
            })

    assistant_text = "\n".join(m.get("content", "") for m in transcript if m.get("role") == "assistant")
    case_turns = case.get("turns") or []
    first_input = case_turns[0].get("input", "") if case_turns else ""
    session = _resolve_evidence(case.get("session"), assistant_text, first_input)

    output: Dict[str, Any] = {"exampleId": example_id, "turns": turns}
    if session is not None:
        output["session"] = session
    if stop_reason:
        output["stopReason"] = stop_reason

    result: Dict[str, Any] = {"output": output, "customConversationMetrics": custom_conversation_metrics}
    if error:
        result["error"] = error
    return result


def _print_conversation_summary(result: Dict[str, Any]) -> None:
    summary = result["summary"]
    print("")
    total = summary.get("total") or 0
    passed = summary.get("passed") or 0
    avg_score = summary.get("avgScore") or 0
    avg_turns = summary.get("avgTurns") or 0
    print(f"  Summary  {passed}/{total} passed - avg score {avg_score:.3f} - avg turns {avg_turns:.2f}")
    print(f"  Results -> {'run ' + result['runId'] if result.get('runId') else 'n/a'}")
    print("")


def eval_conversation(suite_name: str, options: Dict[str, Any]) -> Dict[str, Any]:
    base_url = options.get("baseUrl") or options.get("base_url") or "http://localhost:4097"
    dataset_name = options["datasetName"] if "datasetName" in options else options["dataset_name"]
    project_id = options.get("projectId") or options.get("project_id") or os.environ.get("EVAL_PROJECT_ID")
    datasource_id = (
        options.get("datasourceId")
        or options.get("datasource_id")
        or (os.environ.get("EVAL_DATASOURCE_ID") or "").strip()
        or None
    )
    agent_version = options.get("agentVersion") or options.get("agent_version") or os.environ.get("AGENT_VERSION") or "1.0.0"
    metrics = options.get("metrics") or {"perTurn": {"overall": ["string_similarity"]}, "conversation": []}
    cases = list(options.get("cases") or [])
    max_case_concurrency = _parse_concurrency(
        options.get("caseConcurrency") or options.get("case_concurrency"),
        os.environ.get("EVAL_CASE_CONCURRENCY"),
        1,
    )

    client = EvalClient(base_url)
    dataset_id = client.find_or_create_conversation_dataset(dataset_name, f"Created by eval_conversation: {suite_name}", project_id)

    example_ids = client.upload_conversation_examples(dataset_id, [
        {
            "turns": [
                {
                    "input": str(turn.get("input") or "").strip(),
                    "groundTruth": turn.get("groundTruth"),
                    "output": turn.get("output"),
                    "context": turn.get("context"),
                    "helpers": turn.get("helpers"),
                    "expectedTools": turn.get("expectedTools"),
                    "metadata": turn.get("metadata"),
                }
                for turn in case.get("turns") or []
            ],
            "context": case.get("context"),
            "helpers": case.get("helpers"),
            "expectedTools": case.get("expectedTools"),
            "metadata": {
                "caseId": case.get("id"),
                **(case.get("metadata") or {}),
                **({"datasourceId": datasource_id} if datasource_id else {}),
            },
        }
        for case in cases
    ])

    per_turn_metrics = metrics.get("perTurn") or metrics.get("per_turn") or {"overall": ["string_similarity"]}
    run_id = client.start_conversation_run({
        "datasetId": dataset_id,
        "agentVersion": agent_version,
        "perTurnMetrics": per_turn_metrics,
        "conversationMetrics": metrics.get("conversation") or [],
        "sessionMetrics": metrics.get("session") or [],
    })

    local_executions = _map_with_concurrency(
        list(zip(cases, example_ids)),
        max_case_concurrency,
        lambda pair, _index: _run_conversation_case(pair[0], pair[1]),
    )

    inline_outputs = [execution["output"] for execution in local_executions]
    inline_result = client.execute_conversation_inline(run_id, inline_outputs)
    server_results = list(inline_result.get("results") or [])

    results = []
    for index, case in enumerate(cases):
        local = local_executions[index]
        server = server_results[index] if index < len(server_results) else None

        if not server:
            results.append({
                "id": case.get("id"),
                "turns": [],
                "conversationMetrics": local["customConversationMetrics"],
                "overallScore": 0,
                "passed": False,
                "error": local.get("error") or "Missing server result",
            })
            continue

        turns = []
        for row in server.get("turns") or []:
            turn_result = {
                "turnIndex": row.get("turnIndex"),
                "input": row.get("input") or row.get("userMessage") or "",
                "generatedOutput": row.get("generatedOutput") or row.get("agentResponse") or "",
                "groundTruth": row.get("groundTruth") or row.get("goldenResponse"),
                "actualTools": row.get("actualTools"),
                "turnMetrics": [_metric_to_score(m, "turn") for m in row.get("turnMetrics") or []],
                "turnScore": row.get("turnScore"),
                "durationMs": row.get("durationMs"),
            }
            if row.get("error"):
                turn_result["error"] = row["error"]
            turns.append(turn_result)

        conversation_metrics = [
            _metric_to_score(m, "conversation") for m in server.get("conversationMetrics") or []
        ] + local["customConversationMetrics"]

        result: Dict[str, Any] = {
            "id": case.get("id"),
            "turns": turns,
            "conversationMetrics": conversation_metrics,
            "overallScore": server.get("overallScore"),
            "passed": server.get("passed"),
        }
        error = local.get("error") or server.get("error")
        if error:
            result["error"] = error
        results.append(result)

    avg_turns = sum(len(r["turns"]) for r in results) / len(results) if results else 0

    final_result = {
        "datasetId": dataset_id,
        "runId": run_id,
        "results": results,
        "summary": {
            "total": inline_result.get("total"),
            "passed": inline_result.get("passed"),
            "failed": inline_result.get("failed"),
            "avgScore": inline_result.get("avgScore"),
            "avgTurns": avg_turns,
        },
    }
    _print_conversation_summary(final_result)
    return final_result
