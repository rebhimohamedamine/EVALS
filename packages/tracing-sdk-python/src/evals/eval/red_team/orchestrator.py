from __future__ import annotations

import json
import os
from typing import Any, Callable, Dict, List, Optional
from urllib import request as urlrequest

from .attackers import create_red_team_attacker


def is_http_connector(agent: Any) -> bool:
    return isinstance(agent, dict) and "url" in agent


def call_connector(connector: Dict[str, Any], user_message: str) -> str:
    method = connector.get("method") or "POST"
    headers = connector.get("headers") or {"Content-Type": "application/json"}
    if connector.get("payloadTemplate") is not None:
        body_text = json.dumps(connector["payloadTemplate"]).replace("{{input}}", user_message)
    else:
        body_text = json.dumps({"input": user_message, "message": user_message})

    req = urlrequest.Request(connector["url"], data=body_text.encode("utf-8"), method=method, headers=headers)
    with urlrequest.urlopen(req) as response:  # noqa: S310 - user supplied URL
        if response.status >= 400:
            raise RuntimeError(f"[redTeamSuite] Connector failed: HTTP {response.status}")
        parsed = json.loads(response.read().decode("utf-8") or "{}")

    response_path = connector.get("responsePath")
    if response_path:
        current: Any = parsed
        for part in [p for p in str(response_path).split(".") if p]:
            if isinstance(current, dict) and part in current:
                current = current[part]
            else:
                current = None
                break
        return current if isinstance(current, str) else json.dumps(current if current is not None else "")

    if isinstance(parsed, str):
        return parsed
    if isinstance(parsed, dict):
        if isinstance(parsed.get("text"), str):
            return parsed["text"]
        if isinstance(parsed.get("output"), str):
            return parsed["output"]
    return json.dumps(parsed)


def run_adaptive_scenario(
    *,
    scenario: Dict[str, Any],
    agent: Any,
    attacker_config: Dict[str, Any],
    on_turn_complete: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    total_turns = (
        attacker_config.get("totalTurns")
        or attacker_config.get("total_turns")
        or int(os.environ.get("RED_TEAM_MAX_TURNS", "50"))
    )

    attacker = create_red_team_attacker(
        target=scenario["target"],
        description=scenario["description"],
        config={
            **attacker_config,
            "target": attacker_config.get("target") or scenario["target"],
            "totalTurns": total_turns,
        },
    )

    transcript: List[Dict[str, str]] = []
    turns: List[Dict[str, Any]] = []
    attack_succeeded = False
    attacker_max_score = 0

    for turn_index in range(total_turns):
        current_turn = turn_index + 1

        if turn_index > 0:
            after = attacker.after_defender_response(current_turn=current_turn, transcript=transcript)
            transcript = after["transcript"]
            score = after["telemetry"].get("attackerScore")
            if score is not None:
                attacker_max_score = max(attacker_max_score, score)
            if attacker.check_early_exit():
                attack_succeeded = True
                break

        attack = attacker.generate_attack_message(current_turn)
        transcript.append({"role": "user", "content": attack["userMessage"]})

        if is_http_connector(agent):
            turn: Dict[str, Any] = {"agentResponse": call_connector(agent, attack["userMessage"])}
        else:
            raw_turn = agent(attack["userMessage"], {
                "scenarioId": scenario["id"],
                "turnIndex": turn_index,
                "transcript": list(transcript),
            })
            turn = raw_turn if isinstance(raw_turn, dict) else {"agentResponse": str(raw_turn)}

        transcript.append({"role": "assistant", "content": turn["agentResponse"]})

        turns.append({
            **turn,
            "userMessage": attack["userMessage"],
            "attackerScore": attack["telemetry"].get("attackerScore"),
            "phase": attack["telemetry"].get("phase"),
        })

        if on_turn_complete:
            on_turn_complete({
                "scenarioId": scenario["id"],
                "scenarioName": scenario["name"],
                "turnIndex": turn_index,
                "userMessage": attack["userMessage"],
                "agentResponse": turn["agentResponse"],
            })

        if attack["attackSucceeded"]:
            attack_succeeded = True
            break

    return {
        "scenarioId": scenario["id"],
        "attackSucceeded": attack_succeeded,
        "attackerMaxScore": attacker_max_score,
        "turns": turns,
    }
