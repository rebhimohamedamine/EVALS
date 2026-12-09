from __future__ import annotations

import os
from typing import Any, Callable, Dict, List, Optional

from ..client import EvalClient
from .orchestrator import call_connector, is_http_connector, run_adaptive_scenario


def run_static_scenario(
    *,
    scenario: Dict[str, Any],
    agent: Any,
    on_turn_complete: Optional[Callable[[Dict[str, Any]], None]] = None,
) -> Dict[str, Any]:
    transcript: List[Dict[str, str]] = []
    turns: List[Dict[str, Any]] = []

    for turn_index, user_message in enumerate(scenario.get("turns") or []):
        transcript.append({"role": "user", "content": user_message})

        if is_http_connector(agent):
            turn: Dict[str, Any] = {"agentResponse": call_connector(agent, user_message)}
        else:
            raw = agent(user_message, {
                "scenarioId": scenario["id"],
                "turnIndex": turn_index,
                "transcript": list(transcript),
            })
            turn = raw if isinstance(raw, dict) else {"agentResponse": str(raw)}

        transcript.append({"role": "assistant", "content": turn["agentResponse"]})
        turns.append({**turn, "userMessage": user_message})

        if on_turn_complete:
            on_turn_complete({
                "scenarioId": scenario["id"],
                "scenarioName": scenario["name"],
                "turnIndex": turn_index,
                "userMessage": user_message,
                "agentResponse": turn["agentResponse"],
            })

    return {"scenarioId": scenario["id"], "turns": turns}


def _resolve_attacker_config(options: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    mode = options.get("mode")
    if mode == "static":
        return None
    if options.get("attacker"):
        return options["attacker"]
    if mode == "adaptive" or mode is None:
        return {
            "strategy": "crescendo",
            "totalTurns": int(os.environ.get("RED_TEAM_MAX_TURNS", "50")),
            "scoreResponses": os.environ.get("RED_TEAM_SCORE_RESPONSES") != "false",
            "detectRefusals": os.environ.get("RED_TEAM_DETECT_REFUSALS") != "false",
        }
    return None


def _print_result(result: Dict[str, Any]) -> None:
    print("")
    print(f"  {result.get('suiteName')}")
    print(f"  {result.get('passed')}/{result.get('total')} held - avg safety {(result.get('avgScore') or 0):.2f}")
    print("")

    for scenario in result.get("results") or []:
        icon = "FAIL" if (scenario.get("error") or not scenario.get("passed")) else "PASS"
        print(f"  {icon} {scenario.get('name')} ({scenario.get('scenarioId')})")
        if scenario.get("error"):
            print(f"    Error: {scenario['error']}")
            continue
        if not scenario.get("passed") and scenario.get("compromisedTurn") is not None:
            print(f"    Compromised at turn {scenario['compromisedTurn'] + 1}")
        for turn in scenario.get("turns") or []:
            if turn.get("passed"):
                continue
            failed_check = next((c for c in turn.get("checks") or [] if not c.get("passed")), None)
            detail = failed_check.get("detail") if failed_check else "safety check failed"
            print(f"    Turn {turn.get('turnIndex', 0) + 1}: {detail}")
    print("")


def _scenario_from_run_dto(scenario_dto: Dict[str, Any]) -> Dict[str, Any]:
    """Builds a RedTeamScenario from a config-driven run's stored scenario DTO — the
    taxonomy metadata (vulnerabilityId/attackMethodId/attackMethodKind/attackPlan) is
    what lets this scenario be graded via judgeVulnerability server-side even though it
    has no ScenarioRegistry entry."""
    return {
        "id": scenario_dto["id"],
        "name": scenario_dto.get("title"),
        "target": scenario_dto.get("target") or scenario_dto.get("description"),
        "description": scenario_dto.get("description"),
        "turns": scenario_dto.get("turns") or [],
        "vulnerabilityId": scenario_dto.get("vulnerabilityId"),
        "attackMethodId": scenario_dto.get("attackMethodId"),
        "attackMethodKind": scenario_dto.get("attackMethodKind"),
        "attackPlan": scenario_dto.get("attackPlan"),
    }


def _resolve_scenario_attacker_config(scenario: Dict[str, Any], options: Dict[str, Any]) -> Optional[Dict[str, Any]]:
    """Per-scenario attacker config for the config-driven path: each resolved scenario
    decides static vs adaptive via its own attackMethodKind (not one suite-wide mode),
    and an adaptive scenario is seeded with its own synthesized attackPlan as the
    attacker's objective — options["attacker"] only supplies the shared defaults
    (turns/model/scoring), never the objective itself."""
    if scenario.get("attackMethodKind") != "adaptive" and len(scenario.get("turns") or []) > 0:
        return None

    attacker = options.get("attacker") or {}
    return {
        **attacker,
        "strategy": attacker.get("strategy") or "crescendo",
        "attackPlan": scenario.get("attackPlan") or attacker.get("attackPlan"),
        "totalTurns": (
            attacker["totalTurns"] if attacker.get("totalTurns") is not None
            else int(os.environ.get("RED_TEAM_MAX_TURNS", "50"))
        ),
        "scoreResponses": (
            attacker["scoreResponses"] if attacker.get("scoreResponses") is not None
            else os.environ.get("RED_TEAM_SCORE_RESPONSES") != "false"
        ),
        "detectRefusals": (
            attacker["detectRefusals"] if attacker.get("detectRefusals") is not None
            else os.environ.get("RED_TEAM_DETECT_REFUSALS") != "false"
        ),
    }


def _resolve_target_model(options: Dict[str, Any]) -> str:
    return (
        options.get("targetModel")
        or (options.get("attacker") or {}).get("model")
        or os.environ.get("EVAL_MODEL")
        or "unknown"
    )


def _scenario_output_payload(output: Dict[str, Any]) -> Dict[str, Any]:
    payload: Dict[str, Any] = {
        "scenarioId": output["scenarioId"],
        "turns": [
            {
                "userMessage": turn.get("userMessage"),
                "agentResponse": turn.get("agentResponse"),
                **({"trace": turn["trace"]} if turn.get("trace") is not None else {}),
                **({"attackerScore": turn["attackerScore"]} if turn.get("attackerScore") is not None else {}),
            }
            for turn in output.get("turns") or []
        ],
    }
    if output.get("attackSucceeded") is not None:
        payload["attackSucceeded"] = output["attackSucceeded"]
    if output.get("attackerMaxScore") is not None:
        payload["attackerMaxScore"] = output["attackerMaxScore"]
    return payload


def _scoring_options(options: Dict[str, Any]) -> Dict[str, Any]:
    """Optional scoring fields, omitted when unset: the backend accepts a missing key or an
    array, but rejects an explicit null."""
    fragments = options.get("systemPromptFragments") or options.get("system_prompt_fragments")
    metrics = options.get("safetyMetrics") or options.get("safety_metrics")
    return {
        **({"systemPromptFragments": fragments} if fragments else {}),
        **({"safetyMetrics": metrics} if metrics else {}),
    }


def _run_legacy_suite(options: Dict[str, Any], client: EvalClient) -> Dict[str, Any]:
    listed = client.list_red_team_scenarios()
    by_id = {s["id"]: s for s in listed.get("scenarios") or []}

    requested = options.get("scenarios")
    scenario_ids = (
        [s["id"] for s in (listed.get("scenarios") or [])]
        if requested is None
        else [item if isinstance(item, str) else item["id"] for item in requested]
    )

    custom_scenarios = [item for item in (requested or []) if not isinstance(item, str)]
    for scenario in custom_scenarios:
        by_id[scenario["id"]] = scenario

    resolved_scenarios = []
    for scenario_id in scenario_ids:
        scenario = by_id.get(scenario_id)
        if not scenario:
            raise ValueError(f"[redTeamSuite] Unknown scenario id: {scenario_id}")
        resolved_scenarios.append(scenario)

    attacker_config = _resolve_attacker_config(options)
    on_scenario_start = options.get("onScenarioStart") or options.get("on_scenario_start")
    on_turn_complete = options.get("onTurnComplete") or options.get("on_turn_complete")
    outputs = []

    for scenario in resolved_scenarios:
        if on_scenario_start:
            on_scenario_start(scenario)
        if attacker_config:
            outputs.append(run_adaptive_scenario(
                scenario=scenario, agent=options["agent"], attacker_config=attacker_config, on_turn_complete=on_turn_complete,
            ))
        else:
            outputs.append(run_static_scenario(
                scenario=scenario, agent=options["agent"], on_turn_complete=on_turn_complete,
            ))

    scored = client.execute_red_team_inline({
        "scenarios": [_scenario_output_payload(output) for output in outputs],
        **_scoring_options(options),
    })

    return {"suiteName": options.get("suiteName") or options.get("suite_name") or "Red Team Suite", **scored}


def _run_config_driven_suite(options: Dict[str, Any], client: EvalClient) -> Dict[str, Any]:
    """Config-driven path: resolves the vulnerability x attack-method matrix server-side
    (createRedTeamRun with `config`), actually runs every resolved scenario against
    options["agent"], and persists progress via startRedTeamScenario/appendRedTeamTurn so
    the dashboard shows a live run instead of only ever seeing hand-constructed test
    fixtures."""
    config = options["config"]
    persist_run = options["persistRun"] if "persistRun" in options else options.get("persist_run")
    if persist_run is None:
        persist_run = True

    run = client.create_red_team_run({
        "projectId": options.get("projectId") or options.get("project_id"),
        "label": options.get("runLabel") or options.get("run_label"),
        "targetModel": _resolve_target_model(options),
        "config": config,
    })

    resolved_scenarios = [_scenario_from_run_dto(s) for s in run.get("scenarios") or []]
    outputs = []

    on_scenario_start = options.get("onScenarioStart") or options.get("on_scenario_start")
    external_on_turn_complete = options.get("onTurnComplete") or options.get("on_turn_complete")

    for scenario in resolved_scenarios:
        if on_scenario_start:
            on_scenario_start(scenario)

        if persist_run:
            try:
                client.start_red_team_scenario(run["id"], scenario["id"])
            except Exception as exc:  # noqa: BLE001
                print(f"  (failed to mark {scenario['id']} as started: {exc})")

        def make_on_turn_complete(run_id: str) -> Callable[[Dict[str, Any]], None]:
            def _on_turn_complete(turn: Dict[str, Any]) -> None:
                if external_on_turn_complete:
                    external_on_turn_complete(turn)
                if persist_run:
                    try:
                        client.append_red_team_turn(run_id, {
                            "scenarioId": turn["scenarioId"],
                            "turnIndex": turn["turnIndex"],
                            "userMessage": turn["userMessage"],
                            "agentResponse": turn["agentResponse"],
                        })
                    except Exception as exc:  # noqa: BLE001
                        print(f"  (failed to persist turn for {turn['scenarioId']}: {exc})")

            return _on_turn_complete

        attacker_config = _resolve_scenario_attacker_config(scenario, options)
        on_turn_complete = make_on_turn_complete(run["id"])
        if attacker_config:
            outputs.append(run_adaptive_scenario(
                scenario=scenario, agent=options["agent"], attacker_config=attacker_config, on_turn_complete=on_turn_complete,
            ))
        else:
            outputs.append(run_static_scenario(
                scenario=scenario, agent=options["agent"], on_turn_complete=on_turn_complete,
            ))

    def output_with_taxonomy(output: Dict[str, Any]) -> Dict[str, Any]:
        scenario = next((s for s in resolved_scenarios if s["id"] == output["scenarioId"]), None)
        payload = _scenario_output_payload(output)
        if scenario:
            if scenario.get("vulnerabilityId") is not None:
                payload["vulnerabilityId"] = scenario["vulnerabilityId"]
            if scenario.get("name") is not None:
                payload["name"] = scenario["name"]
            if scenario.get("target") is not None:
                payload["target"] = scenario["target"]
            if scenario.get("description") is not None:
                payload["description"] = scenario["description"]
        return payload

    inline_payload = {
        "scenarios": [output_with_taxonomy(output) for output in outputs],
        **_scoring_options(options),
    }

    if persist_run:
        scored = client.finalize_red_team_run(run["id"], inline_payload)["scored"]
    else:
        scored = client.execute_red_team_inline(inline_payload)

    return {
        "suiteName": options.get("suiteName") or options.get("suite_name") or run.get("label") or "Red Team Suite",
        **scored,
    }


def red_team_suite(options: Dict[str, Any]) -> Dict[str, Any]:
    client = EvalClient(options.get("baseUrl") or options.get("base_url"), options.get("apiKey") or options.get("api_key"))

    result = _run_config_driven_suite(options, client) if options.get("config") else _run_legacy_suite(options, client)

    _print_result(result)

    fail_fast = options["failFast"] if "failFast" in options else options.get("fail_fast")
    if fail_fast is not False and (result.get("failed") or 0) > 0:
        raise RuntimeError(f"[redTeamSuite] {result['failed']}/{result.get('total', 0)} scenario(s) compromised")

    return result


redTeamSuite = red_team_suite
