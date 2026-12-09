from __future__ import annotations

from typing import Any, Dict, List, Tuple

from .random import Random


def split_goldens(goldens: List[Dict[str, Any]], pareto_size: int, random: Random) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Split goldens into feedback + Pareto validation (DeepEval `split_goldens`).
    Always leaves >=1 feedback example when total >= 2.
    Returns (d_feedback, d_pareto)."""
    if pareto_size < 0:
        raise ValueError("paretoSize must be >= 0")

    total = len(goldens)
    if total == 0:
        return [], []
    if total == 1:
        return [], list(goldens)

    chosen_size = min(pareto_size, total - 1)
    indices = random.shuffle(list(range(total)))
    pareto_index_set = set(indices[:chosen_size])

    d_pareto = []
    d_feedback = []
    for i in range(total):
        if i in pareto_index_set:
            d_pareto.append(goldens[i])
        else:
            d_feedback.append(goldens[i])
    return d_feedback, d_pareto


def mean_of_all(scores: List[float]) -> float:
    if not scores:
        return 0
    return sum(scores) / len(scores)


def draw_minibatch(items: List[Dict[str, Any]], minibatch_size: int, random: Random) -> List[Dict[str, Any]]:
    """Sample `minibatch_size` (clamped) items with replacement — DeepEval GEPA."""
    if not items:
        return []
    size = min(minibatch_size, len(items))
    return [items[random.int(len(items))] for _ in range(size)]


def prompts_equivalent(left: Any, right: Any) -> bool:
    """Structural comparison of two `Prompt`-like objects (anything exposing
    `.text_template` / `.messages_template`, i.e. `prompt_optimizer.prompt.Prompt`)."""
    left_is_list = bool(left.messages_template)
    right_is_list = bool(right.messages_template)
    if left_is_list != right_is_list:
        return False

    if left_is_list:
        a = left.messages_template or []
        b = right.messages_template or []
        if len(a) != len(b):
            return False
        return all(
            m["role"] == b[i]["role"] and (m.get("content") or "").strip() == (b[i].get("content") or "").strip()
            for i, m in enumerate(a)
        )

    return (left.text_template or "").strip() == (right.text_template or "").strip()


def sequence_similarity(a: str, b: str) -> float:
    """Simple bigram Dice similarity for near-duplicate instruction filtering."""
    left = a.strip().lower()
    right = b.strip().lower()
    if not left and not right:
        return 1
    if not left or not right:
        return 0
    if left == right:
        return 1

    def grams(text: str) -> set:
        return {text[i : i + 2] for i in range(len(text) - 1)}

    set_a = grams(left)
    set_b = grams(right)
    overlap = len(set_a & set_b)
    return (2 * overlap) / (len(set_a) + len(set_b))
