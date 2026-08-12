import { describe, expect, it } from "vitest";
import {
  accuracyDelta,
  evaluatePairwiseScores,
  filterBySubsets,
  pairScoreFromJudge,
  parsePreferenceJsonl,
  splitTrainTest,
  synthesizeFeedbackFromPairScores,
  type PreferencePair,
} from "../clhf-accuracy";

const pairs: PreferencePair[] = Array.from({ length: 10 }, (_, index) => ({
  id: `p-${index}`,
  prompt: `prompt ${index}`,
  chosen: `chosen ${index}`,
  rejected: `rejected ${index}`,
  subset: index % 2 === 0 ? "chat" : "reasoning",
}));

describe("clhf-accuracy helpers", () => {
  it("splits train/test without overlap and keeps all items", () => {
    const { train, test } = splitTrainTest(pairs, 0.4, 7);
    expect(train.length + test.length).toBe(pairs.length);
    expect(train.length).toBeGreaterThan(0);
    expect(test.length).toBeGreaterThan(0);
    const ids = new Set([...train, ...test].map((pair) => pair.id));
    expect(ids.size).toBe(pairs.length);
  });

  it("computes pairwise accuracy and margins", () => {
    const scores = [
      pairScoreFromJudge("a", 0.9, 0.2),
      pairScoreFromJudge("b", 0.4, 0.6),
      pairScoreFromJudge("c", 0.5, 0.5),
    ];
    const report = evaluatePairwiseScores(scores);
    expect(report.total).toBe(3);
    expect(report.correct).toBe(1);
    expect(report.accuracy).toBeCloseTo(1 / 3);
    expect(report.ties).toBe(1);
    expect(report.meanMargin).toBeCloseTo((0.7 + -0.2 + 0) / 3);
  });

  it("synthesizes mixed agree/disagree feedback from mistakes", () => {
    const subset = pairs.slice(0, 3);
    const scores = [
      pairScoreFromJudge("p-0", 0.9, 0.1),
      pairScoreFromJudge("p-1", 0.2, 0.8),
      pairScoreFromJudge("p-2", 0.7, 0.3),
    ];
    const feedback = synthesizeFeedbackFromPairScores({
      projectId: "demo",
      metricName: "instruction_adherence",
      pairs: subset,
      scores,
    });
    expect(feedback.some((item) => item.verdict === "agree")).toBe(true);
    expect(feedback.some((item) => item.verdict === "disagree")).toBe(true);
    const disagree = feedback.filter((item) => item.verdict === "disagree");
    expect(disagree.every((item) => Boolean(item.qualitativeFeedback?.trim()))).toBe(
      true,
    );
  });

  it("parses preference jsonl and filters subsets", () => {
    const parsed = parsePreferenceJsonl(
      [
        JSON.stringify({
          id: "1",
          prompt: "q",
          chosen: "c",
          rejected: "r",
          subset: "chat",
        }),
        JSON.stringify({
          id: "2",
          prompt: "q2",
          chosen: "c2",
          rejected: "r2",
          subset: "safety",
        }),
      ].join("\n"),
    );
    expect(parsed).toHaveLength(2);
    expect(filterBySubsets(parsed, ["safety"])).toEqual([parsed[1]]);
  });

  it("reports absolute and relative accuracy deltas", () => {
    const before = evaluatePairwiseScores([
      pairScoreFromJudge("a", 0.2, 0.8),
      pairScoreFromJudge("b", 0.9, 0.1),
    ]);
    const after = evaluatePairwiseScores([
      pairScoreFromJudge("a", 0.8, 0.2),
      pairScoreFromJudge("b", 0.9, 0.1),
    ]);
    const delta = accuracyDelta(before, after);
    expect(delta.absolute).toBeCloseTo(0.5);
    expect(delta.relative).toBeCloseTo(1);
  });
});
