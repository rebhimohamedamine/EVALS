from __future__ import annotations

import math
from typing import Any, List, Optional, TypedDict

from ..random import Random


class CategoricalObservation(TypedDict):
    index: int
    score: float


def _count_indexes(observations: List[CategoricalObservation], n: int) -> List[int]:
    counts = [0] * n
    for observation in observations:
        if 0 <= observation["index"] < n:
            counts[observation["index"]] += 1
    return counts


def sample_categorical_tpe(
    *,
    n: int,
    observations: List[CategoricalObservation],
    random: Random,
    gamma: Optional[float] = None,
    min_observations: Optional[int] = None,
) -> int:
    """Lightweight categorical TPE (Optuna-style) without an Optuna dependency.
    Splits observations into good/bad by gamma-quantile, then samples from
    l(x)/g(x) with Laplace-smoothed categorical densities."""
    n = max(1, n)
    if n == 1:
        return 0

    min_obs = min_observations if min_observations is not None else 2
    if len(observations) < min_obs:
        return random.int(n)

    gamma_value = min(0.5, max(0.05, gamma if gamma is not None else 0.25))
    sorted_obs = sorted(observations, key=lambda o: o["score"], reverse=True)
    good_count = max(1, math.floor(len(sorted_obs) * gamma_value))
    good = sorted_obs[:good_count]
    bad = sorted_obs[good_count:]
    bad_set = bad if bad else sorted_obs[len(sorted_obs) // 2 :]

    good_counts = _count_indexes(good, n)
    bad_counts = _count_indexes(bad_set, n)
    good_total = len(good) + n  # Laplace
    bad_total = len(bad_set) + n

    weights = []
    for index in range(n):
        l = (good_counts[index] + 1) / good_total
        g = (bad_counts[index] + 1) / bad_total
        weights.append(l / g)

    total = sum(weights)
    ticket = random.next() * total
    for index in range(n):
        ticket -= weights[index]
        if ticket <= 0:
            return index
    return n - 1
