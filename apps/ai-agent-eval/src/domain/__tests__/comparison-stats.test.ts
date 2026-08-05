import { describe, expect, it } from "vitest";
import {
  bootstrapMeanCI,
  buildPairedScoreDiffs,
  mean,
  pairedComparisonStats,
} from "../comparison-stats";

describe("comparison-stats", () => {
  it("builds a union join without zero-filling missing sides", () => {
    const a = new Map([
      ["c1", 0.8],
      ["c2", 0.6],
      ["c3", 0.4],
    ]);
    const b = new Map([
      ["c1", 0.9],
      ["c2", 0.6],
      ["c4", 0.7],
    ]);

    const diffs = buildPairedScoreDiffs(a, b);
    const byId = new Map(diffs.map((d) => [d.exampleId, d]));

    expect(byId.get("c1")).toMatchObject({
      pairStatus: "paired",
      delta: expect.closeTo(0.1, 5),
    });
    expect(byId.get("c3")).toMatchObject({
      pairStatus: "missing_b",
      scoreB: null,
      delta: null,
    });
    expect(byId.get("c4")).toMatchObject({
      pairStatus: "missing_a",
      scoreA: null,
      delta: null,
    });
  });

  it("is deterministic and produces a CI that contains the mean", () => {
    const values = [0.1, 0.2, 0.15, 0.05, 0.25, 0.3, 0.0, 0.2];
    const first = bootstrapMeanCI(values, { seed: 42, samples: 500 });
    const second = bootstrapMeanCI(values, { seed: 42, samples: 500 });

    expect(first).toEqual(second);
    expect(first!.lo).toBeLessThanOrEqual(mean(values)!);
    expect(first!.hi).toBeGreaterThanOrEqual(mean(values)!);
  });

  it("flags a significant regression only when the CI excludes zero", () => {
    const a = new Map(
      Array.from({ length: 40 }, (_, i) => [`c${i}`, 0.9] as const),
    );
    const b = new Map(
      Array.from({ length: 40 }, (_, i) => [`c${i}`, 0.5] as const),
    );
    const stats = pairedComparisonStats(buildPairedScoreDiffs(a, b), {
      seed: 7,
    });

    expect(stats.nPaired).toBe(40);
    expect(stats.significant).toBe(true);
    expect(stats.direction).toBe("regressed");
    expect(stats.bootstrapCI!.hi).toBeLessThan(0);
    expect(stats.lossRate).toBe(1);
  });

  it("stays inconclusive when deltas straddle zero", () => {
    const a = new Map([
      ["c1", 0.5],
      ["c2", 0.5],
      ["c3", 0.5],
      ["c4", 0.5],
    ]);
    const b = new Map([
      ["c1", 0.9],
      ["c2", 0.1],
      ["c3", 0.9],
      ["c4", 0.1],
    ]);
    const stats = pairedComparisonStats(buildPairedScoreDiffs(a, b), {
      seed: 3,
    });

    expect(stats.significant).toBe(false);
    expect(stats.direction).toBe("inconclusive");
    expect(stats.bootstrapCI!.lo).toBeLessThan(0);
    expect(stats.bootstrapCI!.hi).toBeGreaterThan(0);
  });

  it("reports no stats when there are no paired cases", () => {
    const a = new Map([["c1", 0.5]]);
    const b = new Map([["c2", 0.5]]);
    const stats = pairedComparisonStats(buildPairedScoreDiffs(a, b));

    expect(stats.nPaired).toBe(0);
    expect(stats.nMissingA).toBe(1);
    expect(stats.nMissingB).toBe(1);
    expect(stats.bootstrapCI).toBeNull();
    expect(stats.direction).toBe("inconclusive");
  });
});
