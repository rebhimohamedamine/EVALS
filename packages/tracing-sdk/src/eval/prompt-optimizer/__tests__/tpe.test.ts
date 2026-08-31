import { describe, expect, it } from "vitest";
import { sampleCategoricalTpe } from "../algorithms/tpe";
import { Random } from "../random";

describe("sampleCategoricalTpe", () => {
  it("explores uniformly when observations are scarce", () => {
    const random = new Random(1);
    const picks = new Set<number>();
    for (let i = 0; i < 20; i += 1) {
      picks.add(
        sampleCategoricalTpe({
          n: 4,
          observations: [{ index: 0, score: 1 }],
          random,
          minObservations: 3,
        }),
      );
    }
    expect(picks.size).toBeGreaterThan(1);
  });

  it("prefers high-scoring categories after enough observations", () => {
    const random = new Random(42);
    const observations = [
      ...Array.from({ length: 8 }, () => ({ index: 2, score: 0.95 })),
      ...Array.from({ length: 8 }, () => ({ index: 0, score: 0.1 })),
      ...Array.from({ length: 4 }, () => ({ index: 1, score: 0.2 })),
    ];
    const counts = [0, 0, 0];
    for (let i = 0; i < 80; i += 1) {
      const pick = sampleCategoricalTpe({
        n: 3,
        observations,
        random,
        gamma: 0.25,
        minObservations: 2,
      });
      counts[pick]! += 1;
    }
    expect(counts[2]!).toBeGreaterThan(counts[0]!);
    expect(counts[2]!).toBeGreaterThan(counts[1]!);
  });
});
