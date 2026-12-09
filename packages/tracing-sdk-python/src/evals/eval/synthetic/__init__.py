"""Python port of `eval/synthetic/**` (TypeScript) — the LLM-driven (with
deterministic fallback) synthetic NL-to-SQL benchmark dataset generation
pipeline.

Uses stdlib `sqlite3` instead of the TS source's dynamically-imported
`@duckdb/node-api` — DuckDB there is only a vehicle to write/read a SQLite
file and execute validation SQL, both of which `sqlite3` does natively,
without adding a new dependency.
"""

from __future__ import annotations

from .case_generator import generate_synthetic_case_candidates, get_synthetic_target_counts
from .dataset_creator import (
    create_synthetic_multi_turn_dataset_from_input,
    create_synthetic_single_turn_dataset_from_input,
)
from .generators.from_goldens import generate_from_goldens_cases
from .generators.from_scratch import generate_from_scratch_cases
from .generators.from_tools import generate_from_tools_cases
from .generators.from_trajectory import generate_from_trajectory_cases
from .insight_generator import attach_golden_insights
from .pipeline import generate_synthetic_dataset
from .schema_builder import build_synthetic_schema_and_sqlite
from .sql_validator import validate_synthetic_cases
from .synthetizer import (
    build_from_goldens_prompt,
    build_from_scratch_prompt,
    build_from_tools_prompt,
    build_from_trajectory_prompt,
    synthetizer,
)

__all__ = [
    "generate_synthetic_dataset",
    "generate_synthetic_case_candidates",
    "get_synthetic_target_counts",
    "generate_from_goldens_cases",
    "generate_from_scratch_cases",
    "generate_from_tools_cases",
    "generate_from_trajectory_cases",
    "attach_golden_insights",
    "build_synthetic_schema_and_sqlite",
    "validate_synthetic_cases",
    "synthetizer",
    "build_from_goldens_prompt",
    "build_from_scratch_prompt",
    "build_from_tools_prompt",
    "build_from_trajectory_prompt",
    "create_synthetic_single_turn_dataset_from_input",
    "create_synthetic_multi_turn_dataset_from_input",
]
