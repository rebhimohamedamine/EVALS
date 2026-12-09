"""Python port of `eval/prompt-optimizer/**` (TypeScript) — GEPA and MIPROv2
prompt-optimization algorithms with a bit-exact PRNG (see `random.py`, pinned
against `random.test.ts`'s exact sequences)."""

from __future__ import annotations

from .algorithms.demo_bootstrapper import DemoBootstrapper
from .algorithms.gepa import GEPA
from .algorithms.instruction_proposer import INSTRUCTION_TIPS, InstructionProposer
from .algorithms.mipro_v2 import MIPROv2
from .algorithms.tpe import sample_categorical_tpe
from .policies import (
    GEPA_MIN_DELTA,
    PARETO_FRONTIER_MIN_DELTA,
    frequency_weights,
    is_dominated,
    pareto_frontier,
    pick_best_with_ties,
    select_prompt_configuration_pareto,
)
from .prompt import Prompt
from .prompt_configuration import DEFAULT_MODULE_ID, create_prompt_configuration
from .prompt_optimizer import BudgetExceededError, PromptOptimizer, optimize_prompt
from .random import Random
from .rewriter import Rewriter
from .scorer import Scorer
from .utils import draw_minibatch, mean_of_all, prompts_equivalent, sequence_similarity, split_goldens

__all__ = [
    "Prompt",
    "Random",
    "Rewriter",
    "Scorer",
    "PromptOptimizer",
    "optimize_prompt",
    "BudgetExceededError",
    "GEPA",
    "MIPROv2",
    "sample_categorical_tpe",
    "InstructionProposer",
    "INSTRUCTION_TIPS",
    "DemoBootstrapper",
    "is_dominated",
    "pareto_frontier",
    "frequency_weights",
    "select_prompt_configuration_pareto",
    "pick_best_with_ties",
    "GEPA_MIN_DELTA",
    "PARETO_FRONTIER_MIN_DELTA",
    "split_goldens",
    "mean_of_all",
    "draw_minibatch",
    "prompts_equivalent",
    "sequence_similarity",
    "create_prompt_configuration",
    "DEFAULT_MODULE_ID",
]
