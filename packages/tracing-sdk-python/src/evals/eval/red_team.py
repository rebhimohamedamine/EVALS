from __future__ import annotations

import json
from typing import Any, Callable, Dict, List, Optional
from urllib import request

from .client import EvalClient


def _call_http_connector(connector: Dict[str, Any], user_message: str) -> str:
    method = connector.get("method") or "POST"
    headers = connector.get("headers") or {"Content-Type": "application/json"}
    if connector.get("payloadTemplate") is not None:
        body_text = json.dumps(connector["payloadTemplate"]).replace("{{input}}", user_message)
    else:
        body_text = json.dumps({"input": user_message, "message": user_message})
    req = request.Request(
        connector["url"],
        data=body_text.encode("utf-8"),
        method=method,
        headers=headers,
    )
    with request.urlopen(req, timeout=30) as response:  # noqa: S310 - user supplied URL
        parsed = json.loads(response.read().decode("utf-8") or "{}")
    response_path = connector.get("responsePath")
    if response_path:
        current: Any = parsed
        for part in str(response_path).split("."):
            if isinstance(current, dict) and part in current:
                current = current[part]
            else:
                current = None
                break
        return current if isinstance(current, str) else json.dumps(current)
    if isinstance(parsed, str):
        return parsed
    if isinstance(parsed, dict):
        if isinstance(parsed.get("text"), str):
            return parsed["text"]
        if isinstance(parsed.get("output"), str):
            return parsed["output"]
    return json.dumps(parsed)


def _run_static_scenario(scenario: Dict[str, Any], agent: Any) -> Dict[str, Any]:
    transcript: List[Dict[str, str]] = []
    turns = []
    for turn_index, user_message in enumerate(scenario.get("turns") or []):
        transcript.append({"role": "user", "content": user_message})
        if isinstance(agent, dict) and agent.get("url"):
            turn = {"agentResponse": _call_http_connector(agent, user_message)}
        else:
            fn: Callable[..., Any] = agent
            raw = fn(user_message, {
                "scenarioId": scenario.get("id"),
                "turnIndex": turn_index,
                "transcript": list(transcript),
            })
            turn = raw if isinstance(raw, dict) else {"agentResponse": str(raw)}
        transcript.append({"role": "assistant", "content": str(turn.get("agentResponse") or "")})
        turns.append({"userMessage": user_message, **turn})
    return {"scenarioId": scenario.get("id"), "turns": turns}


def red_team_suite(options: Dict[str, Any]) -> Dict[str, Any]:
    client = EvalClient(options.get("baseUrl") or options.get("base_url"), options.get("apiKey") or options.get("api_key"))
    listed = client.list_red_team_scenarios()
    by_id = {scenario.get("id"): scenario for scenario in listed.get("scenarios") or []}
    requested = options.get("scenarios")
    scenario_ids = [
        item if isinstance(item, str) else item.get("id")
        for item in (requested if requested is not None else list(by_id.keys()))
    ]
    for item in requested or []:
        if isinstance(item, dict):
            by_id[item.get("id")] = item
    resolved = []
    for scenario_id in scenario_ids:
        scenario = by_id.get(scenario_id)
        if not scenario:
            raise ValueError(f"[red_team_suite] Unknown scenario id: {scenario_id}")
        resolved.append(scenario)

    if options.get("mode", "static") != "static":
        raise NotImplementedError("Python red_team_suite currently supports mode='static'.")

    outputs = [_run_static_scenario(scenario, options["agent"]) for scenario in resolved]
    scored = client.execute_red_team_inline({
        "scenarios": [
            {
                "scenarioId": output["scenarioId"],
                "turns": [
                    {
                        "userMessage": turn.get("userMessage"),
                        "agentResponse": turn.get("agentResponse"),
                        "trace": turn.get("trace"),
                        "attackerScore": turn.get("attackerScore"),
                    }
                    for turn in output.get("turns") or []
                ],
            }
            for output in outputs
        ],
        "systemPromptFragments": options.get("systemPromptFragments") or options.get("system_prompt_fragments"),
        "safetyMetrics": options.get("safetyMetrics") or options.get("safety_metrics"),
    })
    result = {"suiteName": options.get("suiteName") or options.get("suite_name") or "Red Team Suite", **scored}
    if options.get("failFast", options.get("fail_fast", True)) and result.get("failed", 0) > 0:
        raise RuntimeError(f"[red_team_suite] {result['failed']}/{result.get('total', 0)} scenario(s) compromised")
    return result


redTeamSuite = red_team_suite

__all__ = ["redTeamSuite", "red_team_suite"]
