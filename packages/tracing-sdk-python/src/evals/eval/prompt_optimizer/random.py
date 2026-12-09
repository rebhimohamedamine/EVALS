from __future__ import annotations

import math
from typing import List, TypeVar

T = TypeVar("T")


class Random:
    """Bit-for-bit port of prompt-optimizer's `Random` class — a simple LCG:
    state = (1664525*state + 1013904223) mod 2**32, next() = state / 2**32.
    Pinned against random.test.ts's exact sequences (see test_random.py)."""

    def __init__(self, seed: int = 1):
        self.state = (seed & 0xFFFFFFFF) or 1

    def next(self) -> float:
        self.state = (1664525 * self.state + 1013904223) & 0xFFFFFFFF
        return self.state / 0x100000000

    def int(self, max_exclusive: int) -> int:
        return math.floor(self.next() * max(1, max_exclusive))

    def pick(self, items: List[T]) -> T:
        if not items:
            raise ValueError("[Random] Cannot pick from an empty array")
        return items[self.int(len(items))]

    def shuffle(self, items: List[T]) -> List[T]:
        copy = list(items)
        index = len(copy) - 1
        while index > 0:
            swap_index = self.int(index + 1)
            copy[index], copy[swap_index] = copy[swap_index], copy[index]
            index -= 1
        return copy
