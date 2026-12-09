from __future__ import annotations

import unittest

from evals.eval.prompt_optimizer.random import Random


class RandomTests(unittest.TestCase):
    """Direct port of prompt-optimizer/__tests__/random.test.ts — this is the
    load-bearing PRNG oracle every downstream algorithm (GEPA, MIPROv2, TPE)
    depends on for cross-language parity."""

    def test_deterministic_same_seed_same_sequence(self):
        a = Random(5)
        b = Random(5)
        self.assertEqual(a.next(), b.next())
        self.assertEqual(a.next(), b.next())
        self.assertEqual(a.next(), b.next())

    def test_expected_lcg_sequence_for_seed_1(self):
        random = Random(1)
        values = [random.next() for _ in range(5)]
        self.assertEqual(values, [
            0.23645552527159452, 0.3692706737201661, 0.5042420323006809,
            0.7048832636792213, 0.05054362863302231,
        ])

    def test_defaults_to_seed_1_when_constructed_with_no_arguments(self):
        with_default = Random()
        with_explicit_seed = Random(1)
        self.assertEqual(with_default.next(), with_explicit_seed.next())

    def test_seed_zero_falls_back_to_seed_one(self):
        seeded_zero = Random(0)
        seeded_one = Random(1)
        self.assertEqual(seeded_zero.next(), seeded_one.next())

    def test_int_n_stays_within_bounds_and_matches_expected_sequence(self):
        random = Random(42)
        values = [random.int(10) for _ in range(5)]
        self.assertEqual(values, [2, 0, 5, 2, 3])
        for value in values:
            self.assertGreaterEqual(value, 0)
            self.assertLess(value, 10)

    def test_int_zero_never_divides_by_zero_and_always_returns_zero(self):
        random = Random(9)
        self.assertEqual(random.int(0), 0)
        self.assertEqual(random.int(0), 0)

    def test_pick_returns_expected_element_for_fixed_seed(self):
        random = Random(7)
        picks = [random.pick(["a", "b", "c"]) for _ in range(3)]
        self.assertEqual(picks, ["a", "c", "b"])

    def test_pick_throws_on_empty_array(self):
        random = Random(1)
        with self.assertRaises(ValueError):
            random.pick([])

    def test_shuffle_returns_expected_permutation_for_fixed_seed(self):
        random = Random(3)
        shuffled = random.shuffle([1, 2, 3, 4, 5])
        self.assertEqual(shuffled, [1, 5, 4, 3, 2])

    def test_shuffle_does_not_mutate_input(self):
        random = Random(3)
        original = [1, 2, 3, 4, 5]
        random.shuffle(original)
        self.assertEqual(original, [1, 2, 3, 4, 5])

    def test_shuffle_is_a_permutation(self):
        random = Random(123)
        input_items = ["x", "y", "z", "w"]
        shuffled = random.shuffle(input_items)
        self.assertEqual(len(shuffled), len(input_items))
        self.assertEqual(sorted(shuffled), sorted(input_items))

    def test_shuffle_on_empty_array_returns_empty_array(self):
        random = Random(1)
        self.assertEqual(random.shuffle([]), [])


if __name__ == "__main__":
    unittest.main()
