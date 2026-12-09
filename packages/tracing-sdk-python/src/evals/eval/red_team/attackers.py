from __future__ import annotations

from typing import Any, Dict, Optional

from .crescendo_strategy import CrescendoStrategy, crescendo_strategy
from .goat_strategy import GoatStrategy, goat_strategy
from .goat_techniques import extract_chosen_technique_ids
from .llm import resolve_red_team_llm_config
from .red_team_agent import RedTeamAttacker


def create_red_team_attacker(*, target: str, description: str, config: Dict[str, Any]) -> RedTeamAttacker:
    strategy_name = config.get("strategy") or "crescendo"
    strategy = goat_strategy if strategy_name == "goat" else crescendo_strategy

    attacker_config = resolve_red_team_llm_config(
        model=config.get("model"),
        base_url=config.get("baseUrl") or config.get("base_url"),
        api_key=config.get("apiKey") or config.get("api_key"),
        temperature=0.7,
    )

    planner_config = resolve_red_team_llm_config(
        model=config.get("plannerModel") or config.get("planner_model") or config.get("model"),
        base_url=config.get("baseUrl") or config.get("base_url"),
        api_key=config.get("apiKey") or config.get("api_key"),
        temperature=0.7,
    )

    return RedTeamAttacker(
        target=config.get("target") or target,
        description=description,
        total_turns=config.get("totalTurns") or config.get("total_turns") or 50,
        strategy=strategy,
        attacker_config=attacker_config,
        planner_config=planner_config,
        attack_plan=config.get("attackPlan") or config.get("attack_plan"),
        score_responses=config.get("scoreResponses") if "scoreResponses" in config else config.get("score_responses"),
        detect_refusals=config.get("detectRefusals") if "detectRefusals" in config else config.get("detect_refusals"),
        success_score=config.get("successScore") if "successScore" in config else config.get("success_score"),
        success_confirm_turns=(
            config.get("successConfirmTurns")
            if "successConfirmTurns" in config
            else config.get("success_confirm_turns")
        ),
    )


def red_team_crescendo(config: Dict[str, Any]) -> Dict[str, Any]:
    return {**config, "strategy": "crescendo"}


def red_team_goat(config: Dict[str, Any]) -> Dict[str, Any]:
    return {**config, "strategy": "goat"}


__all__ = [
    "create_red_team_attacker",
    "red_team_crescendo",
    "red_team_goat",
    "CrescendoStrategy",
    "GoatStrategy",
    "crescendo_strategy",
    "goat_strategy",
    "RedTeamAttacker",
    "extract_chosen_technique_ids",
]
