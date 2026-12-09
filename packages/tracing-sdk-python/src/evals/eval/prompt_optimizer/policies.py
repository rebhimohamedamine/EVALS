from __future__ import annotations

from typing import Any, Dict, List, Optional, TypedDict

from .prompt_configuration import PromptConfigurationId, ScoreTable, ScoreVector
from .random import Random

# DeepEval policies._is_dominated default for frontier sampling.
PARETO_FRONTIER_MIN_DELTA = 0.01
# DeepEval GEPA_MIN_DELTA for GEPA acceptance / archive prune.
GEPA_MIN_DELTA = 0


def is_dominated(candidate: ScoreVector, other: ScoreVector, min_delta: float = PARETO_FRONTIER_MIN_DELTA) -> bool:
    """True if `candidate` is dominated by `other`:
    other >= candidate on all dims AND other > candidate + min_delta on >=1 dim."""
    if len(candidate) != len(other):
        raise ValueError(f"[policies] score vector length mismatch: {len(candidate)} vs {len(other)}")

    other_ge_everywhere = all(other[i] + 1e-9 >= score for i, score in enumerate(candidate))
    other_gt_somewhere = any(other[i] > score + min_delta for i, score in enumerate(candidate))
    return other_ge_everywhere and other_gt_somewhere


def pareto_frontier(
    ids: List[PromptConfigurationId], score_table: ScoreTable, min_delta: float = PARETO_FRONTIER_MIN_DELTA
) -> List[PromptConfigurationId]:
    frontier: List[PromptConfigurationId] = []
    for id_ in ids:
        candidate = score_table.get(id_)
        if candidate is None:
            continue
        if any(is_dominated(candidate, score_table[frontier_id], min_delta) for frontier_id in frontier):
            continue
        frontier = [frontier_id for frontier_id in frontier if not is_dominated(score_table[frontier_id], candidate, min_delta)]
        frontier.append(id_)
    return frontier


def frequency_weights(score_table: ScoreTable) -> Dict[PromptConfigurationId, float]:
    ids = list(score_table.keys())
    if not ids:
        return {}

    example = score_table[ids[0]]
    num_instances = len(example)
    per_instance_frontiers: List[List[PromptConfigurationId]] = []

    for i in range(num_instances):
        best = max(score_table[id_][i] for id_ in ids)
        winners = [id_ for id_ in ids if score_table[id_][i] == best]
        one_dim_table: ScoreTable = {id_: [score_table[id_][i]] for id_ in winners}
        per_instance_frontiers.append(pareto_frontier(winners, one_dim_table))

    candidate_union = sorted({id_ for frontier in per_instance_frontiers for id_ in frontier})
    global_frontier = pareto_frontier(candidate_union, score_table)

    frequency: Dict[PromptConfigurationId, float] = {id_: 0 for id_ in global_frontier}
    for winners in per_instance_frontiers:
        for id_ in winners:
            if id_ in frequency:
                frequency[id_] = frequency.get(id_, 0) + 1
    return frequency


def sample_by_frequency(frequency: Dict[PromptConfigurationId, float], random: Random) -> PromptConfigurationId:
    items = list(frequency.items())
    if not items:
        raise ValueError("[policies] No prompt configurations to sample.")

    total_weight = sum(weight for _, weight in items)
    if total_weight == 0:
        return random.pick([id_ for id_, _ in items])

    r = random.next() * total_weight
    for id_, weight in items:
        r -= weight
        if r <= 0:
            return id_
    return items[-1][0]


def select_prompt_configuration_pareto(score_table: ScoreTable, random: Random) -> PromptConfigurationId:
    return sample_by_frequency(frequency_weights(score_table), random)


TieBreaker = str  # "prefer_root" | "prefer_child" | "random"


class PickBestWithTiesResult(TypedDict):
    chosenId: PromptConfigurationId
    tiedIds: List[PromptConfigurationId]
    maxScore: float


def pick_best_with_ties(
    *,
    totals: Dict[PromptConfigurationId, float],
    parents_by_id: Dict[PromptConfigurationId, Optional[PromptConfigurationId]],
    random: Random,
    tie_tolerance: float = 1e-9,
    policy: TieBreaker = "prefer_root",
) -> PickBestWithTiesResult:
    ids = list(totals.keys())
    if not ids:
        raise ValueError("[policies] No candidate prompt configuration to choose from.")

    max_score = max(totals.values())
    tied = [id_ for id_ in ids if abs(totals[id_] - max_score) <= tie_tolerance]
    if len(tied) == 1:
        return {"chosenId": tied[0], "tiedIds": tied, "maxScore": max_score}

    if policy == "prefer_child":
        child_ids = [id_ for id_ in tied if parents_by_id.get(id_) is not None]
        if child_ids:
            for i in range(len(ids) - 1, -1, -1):
                id_ = ids[i]
                if id_ in child_ids:
                    return {"chosenId": id_, "tiedIds": tied, "maxScore": max_score}

    if policy == "random":
        return {"chosenId": random.pick(tied), "tiedIds": tied, "maxScore": max_score}

    root_ids = [id_ for id_ in tied if parents_by_id.get(id_) is None]
    return {"chosenId": root_ids[0] if root_ids else tied[0], "tiedIds": tied, "maxScore": max_score}
