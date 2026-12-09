import { describe, expect, it } from "vitest";
import { explainEvalRegression } from "../evi/explain-eval-regression";
import type { VersionComparisonResult } from "../use-cases/compare-versions.use-case";

function baseComparison(
  patch?: Partial<VersionComparisonResult>,
): VersionComparisonResult {
  return {
    dataset: { id: "ds-1" as never, name: "demo" },
    versionA: {
      runId: "run-a" as never,
      agentVersion: "v1",
      completedAt: "2026-01-01T00:00:00.000Z",
      isComplete: true,
      completedCases: 3,
      totalCases: 3,
    },
    versionB: {
      runId: "run-b" as never,
      agentVersion: "v2",
      completedAt: "2026-01-02T00:00:00.000Z",
      isComplete: true,
      completedCases: 3,
      totalCases: 3,
    },
    summary: {
      improved: 0,
      regressed: 2,
      unchanged: 1,
      successRateA: 0.8,
      successRateB: 0.5,
      avgScoreA: 0.82,
      avgScoreB: 0.55,
      avgDelta: -0.27,
    },
    operational: {
      variantA: {
        totalCases: 3,
        failedCases: 0,
        successRate: 0.8,
        avgScore: 0.82,
        avgLatencyMs: 100,
        totalPromptTokens: 10,
        totalCompletionTokens: 10,
        totalTokens: 20,
        totalCostUsd: 0.01,
        examplesWithOperationalData: 3,
      },
      variantB: {
        totalCases: 3,
        failedCases: 1,
        successRate: 0.5,
        avgScore: 0.55,
        avgLatencyMs: 160,
        totalPromptTokens: 12,
        totalCompletionTokens: 12,
        totalTokens: 24,
        totalCostUsd: 0.015,
        examplesWithOperationalData: 3,
      },
      delta: {
        avgLatencyMs: 60,
        totalPromptTokens: 2,
        totalCompletionTokens: 2,
        totalTokens: 4,
        totalCostUsd: 0.005,
        totalTokensPct: 20,
        totalCostPct: 50,
      },
    },
    stats: {
      nPaired: 3,
      nMissingA: 0,
      nMissingB: 0,
      meanDelta: -0.27,
      meanA: 0.82,
      meanB: 0.55,
      winRate: 0,
      lossRate: 0.66,
      tieRate: 0.34,
      bootstrapCI: { mean: -0.27, lo: -0.4, hi: -0.1, samples: 1000, alpha: 0.05 },
      significant: true,
      direction: "regressed",
    },
    diagnostics: {
      valid: true,
      reasons: [],
      caseCounts: {
        dataset: 3,
        beforeResults: 3,
        afterResults: 3,
        paired: 3,
        missingBefore: 0,
        missingAfter: 0,
      },
      metrics: [
        {
          metric: "exact_match",
          before: 0.8,
          after: 0.4,
          delta: -0.4,
          percent: -50,
          winRate: 0,
        },
      ],
      conclusion: "Overall quality declined between the compared runs.",
    },
    cases: [
      {
        exampleId: "ex-1",
        caseId: "c1",
        input: "q1",
        groundTruth: "a1",
        agentOutputA: "a1",
        agentOutputB: "wrong",
        scoreA: 1,
        scoreB: 0.2,
        delta: -0.8,
        status: "regressed",
        pairStatus: "paired",
        operational: {
          latencyMsA: 10,
          latencyMsB: 20,
          promptTokensA: 1,
          promptTokensB: 1,
          completionTokensA: 1,
          completionTokensB: 1,
          totalTokensA: 2,
          totalTokensB: 2,
          costUsdA: 0,
          costUsdB: 0,
        },
        metricsA: [],
        metricsB: [],
      },
      {
        exampleId: "ex-2",
        caseId: "c2",
        input: "q2",
        groundTruth: "a2",
        agentOutputA: "a2",
        agentOutputB: "a2",
        scoreA: 0.9,
        scoreB: 0.5,
        delta: -0.4,
        status: "regressed",
        pairStatus: "paired",
        operational: {
          latencyMsA: 10,
          latencyMsB: 20,
          promptTokensA: 1,
          promptTokensB: 1,
          completionTokensA: 1,
          completionTokensB: 1,
          totalTokensA: 2,
          totalTokensB: 2,
          costUsdA: 0,
          costUsdB: 0,
        },
        metricsA: [],
        metricsB: [],
      },
    ],
    ...patch,
  };
}

describe("explainEvalRegression", () => {
  it("flags confirmed regression when stats are significant", () => {
    const result = explainEvalRegression(baseComparison());
    expect(result.diagnosis.confidence).toBe("confirmed");
    expect(result.diagnosis.failure_mode).toBe("eval.regression");
    expect(result.topRegressions).toHaveLength(2);
    expect(result.message).toContain("Top regressions");
    expect(result.message).toContain("exact_match");
  });

  it("reports stable when nothing moved", () => {
    const result = explainEvalRegression(
      baseComparison({
        summary: {
          improved: 0,
          regressed: 0,
          unchanged: 3,
          successRateA: 0.8,
          successRateB: 0.8,
          avgScoreA: 0.8,
          avgScoreB: 0.8,
          avgDelta: 0,
        },
        stats: {
          nPaired: 3,
          nMissingA: 0,
          nMissingB: 0,
          meanDelta: 0,
          meanA: 0.8,
          meanB: 0.8,
          winRate: 0,
          lossRate: 0,
          tieRate: 1,
          bootstrapCI: null,
          significant: false,
          direction: "inconclusive",
        },
        cases: [],
        diagnostics: {
          valid: true,
          reasons: [],
          caseCounts: {
            dataset: 3,
            beforeResults: 3,
            afterResults: 3,
            paired: 3,
            missingBefore: 0,
            missingAfter: 0,
          },
          metrics: [],
          conclusion: "No meaningful change.",
        },
      }),
    );
    expect(result.diagnosis.failure_mode).toBe("eval.stable_or_improved");
    expect(result.message).toContain("No regressions");
  });
});
