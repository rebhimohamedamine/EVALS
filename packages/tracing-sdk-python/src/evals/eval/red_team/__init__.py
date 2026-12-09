"""Python port of `eval/red-team/**` (TypeScript) — adaptive red-team attacker
engine (Crescendo/GOAT strategies) plus the legacy and config-driven suite
runners."""

from .attackers import (
    CrescendoStrategy,
    GoatStrategy,
    RedTeamAttacker,
    create_red_team_attacker,
    crescendo_strategy,
    extract_chosen_technique_ids,
    goat_strategy,
    red_team_crescendo,
    red_team_goat,
)
from .orchestrator import run_adaptive_scenario
from .runner import red_team_suite, run_static_scenario

redTeamSuite = red_team_suite
createRedTeamAttacker = create_red_team_attacker
redTeamCrescendo = red_team_crescendo
redTeamGoat = red_team_goat

__all__ = [
    "red_team_suite",
    "redTeamSuite",
    "run_static_scenario",
    "run_adaptive_scenario",
    "create_red_team_attacker",
    "createRedTeamAttacker",
    "red_team_crescendo",
    "redTeamCrescendo",
    "red_team_goat",
    "redTeamGoat",
    "CrescendoStrategy",
    "GoatStrategy",
    "crescendo_strategy",
    "goat_strategy",
    "RedTeamAttacker",
    "extract_chosen_technique_ids",
]
