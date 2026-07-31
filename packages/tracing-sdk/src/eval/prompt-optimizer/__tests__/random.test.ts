import { describe, expect, it } from "vitest";
import { Random } from "../random";

describe("Random", () => {
  it("is deterministic: the same seed always produces the same sequence", () => {
    const a = new Random(5);
    const b = new Random(5);

    expect(a.next()).toBe(b.next());
    expect(a.next()).toBe(b.next());
    expect(a.next()).toBe(b.next());
  });

  it("produces the expected LCG sequence for seed=1", () => {
    const random = new Random(1);

    const values = [
      random.next(),
      random.next(),
      random.next(),
      random.next(),
      random.next(),
    ];

    expect(values).toEqual([
      0.23645552527159452,
      0.3692706737201661,
      0.5042420323006809,
      0.7048832636792213,
      0.05054362863302231,
    ]);
  });

  it("defaults to seed=1 when constructed with no arguments", () => {
    const withDefault = new Random();
    const withExplicitSeed = new Random(1);

    expect(withDefault.next()).toBe(withExplicitSeed.next());
  });

  it("treats a seed of 0 the same as seed=1 (falls back so state is never stuck at 0)", () => {
    const seededZero = new Random(0);
    const seededOne = new Random(1);

    expect(seededZero.next()).toBe(seededOne.next());
  });

  it("int(n) stays within [0, n) and matches the expected sequence for a fixed seed", () => {
    const random = new Random(42);

    const values = Array.from({ length: 5 }, () => random.int(10));

    expect(values).toEqual([2, 0, 5, 2, 3]);
    values.forEach((value) => {
      expect(value).toBeGreaterThanOrEqual(0);
      expect(value).toBeLessThan(10);
    });
  });

  it("int(0) never divides by zero and always returns 0", () => {
    const random = new Random(9);

    expect(random.int(0)).toBe(0);
    expect(random.int(0)).toBe(0);
  });

  it("pick() returns the expected element for a fixed seed", () => {
    const random = new Random(7);

    const picks = [
      random.pick(["a", "b", "c"]),
      random.pick(["a", "b", "c"]),
      random.pick(["a", "b", "c"]),
    ];

    expect(picks).toEqual(["a", "c", "b"]);
  });

  it("pick() throws on an empty array instead of returning undefined", () => {
    const random = new Random(1);

    expect(() => random.pick([])).toThrow(
      "[Random] Cannot pick from an empty array",
    );
  });

  it("shuffle() returns the expected permutation for a fixed seed", () => {
    const random = new Random(3);

    const shuffled = random.shuffle([1, 2, 3, 4, 5]);

    expect(shuffled).toEqual([1, 5, 4, 3, 2]);
  });

  it("shuffle() does not mutate the input array", () => {
    const random = new Random(3);
    const original = [1, 2, 3, 4, 5];

    random.shuffle(original);

    expect(original).toEqual([1, 2, 3, 4, 5]);
  });

  it("shuffle() is a permutation: same elements, same length", () => {
    const random = new Random(123);
    const input = ["x", "y", "z", "w"];

    const shuffled = random.shuffle(input);

    expect(shuffled).toHaveLength(input.length);
    expect([...shuffled].sort()).toEqual([...input].sort());
  });

  it("shuffle() on an empty array returns an empty array", () => {
    const random = new Random(1);

    expect(random.shuffle([])).toEqual([]);
  });
});
