from __future__ import annotations

import json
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
    match = re.search(r"```(?:sql)?\s*(.*?)```", text, re.IGNORECASE | re.DOTALL)
    if match:
        return match.group(1).strip()
    match = re.search(r"\b(WITH|SELECT|INSERT|UPDATE|DELETE)\b[\s\S]*", text, re.IGNORECASE)
    return match.group(0).strip() if match else text


def _parse_structured_output(output: Any) -> Dict[str, Any]:
    if isinstance(output, dict):
        return output
    text = str(output)
    stripped = text.strip()
    if stripped.startswith("{") and stripped.endswith("}"):
        try:
            parsed = json.loads(stripped)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _agent_text(output: Any) -> str:
    if isinstance(output, str):
        return output
    try:
        return json.dumps(output, separators=(",", ":"))
    except TypeError:
        return str(output)


def _is_sql_like(dataset_name: str, input_value: str, ground_truth: str) -> bool:
    return (
        dataset_name.startswith("sql-")
        or "bird" in dataset_name
        or re.search(r"\b(sql|query)\b", input_value, re.IGNORECASE) is not None
        or re.match(r"\s*(SELECT|WITH|INSERT|UPDATE|DELETE)\b", ground_truth, re.IGNORECASE) is not None
    )


def eval_suite(suite_name: str, options: Dict[str, Any]) -> Dict[str, Any]:
    base_url = options.get("baseUrl") or options.get("base_url") or "http://localhost:4097"
    dataset_name = options["datasetName"] if "datasetName" in options else options["dataset_name"]
    project_id = options.get("projectId") or options.get("project_id") or os.environ.get("EVAL_PROJECT_ID")
    agent_version = options.get("agentVersion") or options.get("agent_version") or os.environ.get("AGENT_VERSION") or "1.0.0"
    metrics = options.get("metrics") or {"overall": ["string_similarity"]}
    cases = list(options.get("cases") or [])
    benchmark_meta = options.get("benchmarkMeta") or options.get("benchmark_meta")
    client = EvalClient(base_url)

    dataset_id = client.find_or_create_dataset(dataset_name, f"Created by eval_suite: {suite_name}", project_id)
    example_ids = client.upload_examples(dataset_id, [
        {
            "input": case.get("input"),
            "groundTruth": _ground_truth(case),
            "metadata": {"caseId": case.get("id"), **(case.get("metadata") or {})},
        }
        for case in cases
    ])
    run_id = (
        client.start_benchmark_run({
            "datasetId": dataset_id,
            "agentVersion": agent_version,
            "metrics": metrics,
            "benchmarkMeta": benchmark_meta,
        })
        if benchmark_meta
        else client.start_run({"datasetId": dataset_id, "agentVersion": agent_version, "metrics": metrics})
    )

    inline_outputs = []
    local_errors: List[Optional[str]] = []
    raw_outputs: List[str] = []
    for index, case in enumerate(cases):
        started = time.perf_counter()
        try:
            agent = case["agent"]
            output = agent(case.get("input"))
            duration_ms = int((time.perf_counter() - started) * 1000)
            raw_output = _agent_text(output)
            structured = _parse_structured_output(output)
            answer = structured.get("answer") or structured.get("output") or structured.get("text") or raw_output
            sql_source = structured.get("generatedSql") or structured.get("sql") or structured.get("query") or raw_output
            ground_truth = _ground_truth(case)
            generated = _extract_sql_from_text(str(sql_source)) if _is_sql_like(dataset_name, str(case.get("input")), ground_truth) else str(answer)
            custom_metrics = []
            for metric in case.get("customMetrics") or case.get("custom_metrics") or []:
                try:
                    score_raw = metric["fn"](str(answer), ground_truth)
                    score = float(score_raw.get("score") if isinstance(score_raw, dict) else score_raw)
                    custom_metrics.append({
                        "name": metric.get("name"),
                        "score": max(0.0, min(1.0, score)),
                        "passed": score >= 0.8,
                        **({"detail": score_raw.get("detail")} if isinstance(score_raw, dict) and score_raw.get("detail") else {}),
                    })
                except Exception:
                    custom_metrics.append({"name": metric.get("name"), "score": 0, "passed": False, "detail": "metric fn threw"})
            inline_outputs.append({
                "exampleId": example_ids[index],
                "generatedOutput": generated,
                "durationMs": duration_ms,
                "metadata": {"caseId": case.get("id"), **(case.get("metadata") or {})},
                "customMetrics": custom_metrics,
                "actualTools": structured.get("actualTools") or structured.get("toolCalls"),
                "tokenUsage": structured.get("usage") or structured.get("tokenUsage"),
                "trace": case.get("trace"),
                "session": case.get("session"),
            })
            local_errors.append(None)
            raw_outputs.append(raw_output)
        except Exception as exc:  # noqa: BLE001
            inline_outputs.append({"exampleId": example_ids[index], "generatedOutput": "", "customMetrics": []})
            local_errors.append(str(exc))
            raw_outputs.append("")

    inline_result = client.execute_inline(run_id, inline_outputs)
    server_results = list(inline_result.get("results") or [])
    results = []
    for index, case in enumerate(cases):
        server = server_results[index] if index < len(server_results) else {}
        metrics_out = [
            {"name": metric.get("name") or metric.get("metric") or "(unknown)", **metric}
            for metric in server.get("metrics", [])
        ]
        score = float(server.get("score") or 0)
        result = {
            "id": case.get("id"),
            "input": case.get("input"),
            "generatedOutput": server.get("generatedOutput") or inline_outputs[index].get("generatedOutput") or "",
            "rawOutput": raw_outputs[index],
            "groundTruth": server.get("groundTruth") or _ground_truth(case),
            "metrics": metrics_out,
            "score": score,
            "passed": bool(server.get("passed")) if not local_errors[index] else False,
            "durationMs": inline_outputs[index].get("durationMs") or 0,
            **({"error": local_errors[index]} if local_errors[index] else {}),
        }
        results.append(result)

    passed = sum(1 for result in results if result["passed"])
    total = len(results)
    return {
        "datasetId": dataset_id,
        "runId": run_id,
        "results": results,
        "summary": {
            "total": total,
            "passed": passed,
            "failed": total - passed,
            "avgScore": sum(float(result["score"]) for result in results) / total if total else 0,
        },
    }


def eval_conversation(suite_name: str, options: Dict[str, Any]) -> Dict[str, Any]:
    base_url = options.get("baseUrl") or options.get("base_url") or "http://localhost:4097"
    dataset_name = options["datasetName"] if "datasetName" in options else options["dataset_name"]
    project_id = options.get("projectId") or options.get("project_id") or os.environ.get("EVAL_PROJECT_ID")
    agent_version = options.get("agentVersion") or options.get("agent_version") or os.environ.get("AGENT_VERSION") or "1.0.0"
    client = EvalClient(base_url)
    dataset_id = client.find_or_create_conversation_dataset(dataset_name, f"Created by eval_conversation: {suite_name}", project_id)
    cases = list(options.get("cases") or [])
    example_ids = client.upload_conversation_examples(dataset_id, [
        {"turns": case.get("turns") or [], "metadata": {"caseId": case.get("id"), **(case.get("metadata") or {})}}
        for case in cases
    ])
    run_id = client.start_conversation_run({
        "datasetId": dataset_id,
        "agentVersion": agent_version,
        "perTurnMetrics": options.get("perTurnMetrics") or options.get("per_turn_metrics") or options.get("metrics") or {},
        "conversationMetrics": options.get("conversationMetrics") or options.get("conversation_metrics") or [],
        "sessionMetrics": options.get("sessionMetrics") or options.get("session_metrics") or [],
    })
    outputs = []
    for index, case in enumerate(cases):
        turns = []
        history = []
        agent: Callable[..., Any] = case["agent"]
        for turn in case.get("turns") or []:
            started = time.perf_counter()
            response = agent(turn.get("input"), history)
            duration_ms = int((time.perf_counter() - started) * 1000)
            response_text = _agent_text(response)
            turns.append({"generatedOutput": response_text, "durationMs": duration_ms, "customMetrics": []})
            history.append({"role": "user", "content": turn.get("input")})
            history.append({"role": "assistant", "content": response_text})
        outputs.append({"exampleId": example_ids[index], "turns": turns, "session": case.get("session")})
    inline_result = client.execute_conversation_inline(run_id, outputs)
    return {"datasetId": dataset_id, "runId": run_id, **inline_result}
