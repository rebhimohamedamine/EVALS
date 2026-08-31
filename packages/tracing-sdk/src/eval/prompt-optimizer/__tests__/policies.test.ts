import { describe, expect, it } from "vitest";
import {
  frequencyWeights,
  isDominated,
  paretoFrontier,
  pickBestWithTies,
  selectPromptConfigurationPareto,
  GEPA_MIN_DELTA,
} from "../policies";
import { Random } from "../random";
import { meanOfAll, splitGoldens } from "../utils";
import type { Golden } from "../types";

describe("isDominated", () => {
  it("detects strict domination with minDelta 0", () => {
    expect(
      isDominated([0.6, 0.55, 0.5], [0.75, 0.7, 0.65], GEPA_MIN_DELTA),
    ).toBe(true);
  });

  it("keeps specialists mutually non-dominated", () => {
    expect(isDominated([0.9, 0.6, 0.7], [0.7, 0.8, 0.7], GEPA_MIN_DELTA)).toBe(
      false,
    );
    expect(isDominated([0.7, 0.8, 0.7], [0.9, 0.6, 0.7], GEPA_MIN_DELTA)).toBe(
      false,
    );
  });

  it("treats equal vectors as non-dominating", () => {
    expect(isDominated([0.5, 0.5], [0.5, 0.5], GEPA_MIN_DELTA)).toBe(false);
  });
});

describe("paretoFrontier", () => {
  it("keeps non-dominated specialists", () => {
    const table = {
      p0: [0.6, 0.55, 0.5],
      p1: [0.75, 0.7, 0.65],
      p2: [0.65, 0.85, 0.55],
      p3: [0.6, 0.6, 0.8],
    };
    const frontier = paretoFrontier(
      Object.keys(table),
      table,
      GEPA_MIN_DELTA,
    ).sort();
    expect(frontier).toEqual(["p1", "p2", "p3"]);
  });
});

describe("selectPromptConfigurationPareto", () => {
  it("samples only from the global frontier", () => {
    const table = {
      root: [0.5, 0.5],
      a: [0.9, 0.2],
      b: [0.2, 0.9],
    };
    const random = new Random(1);
    const picked = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      picked.add(selectPromptConfigurationPareto(table, random));
    }
    expect(picked.has("root")).toBe(false);
    expect(picked.has("a")).toBe(true);
    expect(picked.has("b")).toBe(true);
  });
});

describe("frequencyWeights", () => {
  it("counts wins on the global frontier", () => {
    const weights = frequencyWeights({
      a: [0.9, 0.1],
      b: [0.1, 0.9],
    });
    expect(weights.a).toBeGreaterThan(0);
    expect(weights.b).toBeGreaterThan(0);
  });
});

describe("pickBestWithTies", () => {
  it("prefers children when policy is prefer_child", () => {
    const { chosenId } = pickBestWithTies({
      totals: { root: 0.8, child: 0.8 },
      parentsById: { root: null, child: "root" },
      random: new Random(1),
      policy: "prefer_child",
    });
    expect(chosenId).toBe("child");
  });
});

describe("splitGoldens", () => {
  it("always leaves at least one feedback example", () => {
    const goldens: Golden[] = [
      { id: "1", input: "a", groundTruth: "a" },
      { id: "2", input: "b", groundTruth: "b" },
      { id: "3", input: "c", groundTruth: "c" },
    ];
    const { dFeedback, dPareto } = splitGoldens(goldens, 10, new Random(2));
    expect(dPareto).toHaveLength(2);
    expect(dFeedback).toHaveLength(1);
  });
});

describe("meanOfAll", () => {
  it("averages scores", () => {
    expect(meanOfAll([1, 0.5, 0])).toBeCloseTo(0.5);
  });
});
