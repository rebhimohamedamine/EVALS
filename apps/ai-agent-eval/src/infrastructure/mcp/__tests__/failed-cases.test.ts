import { describe, expect, it } from "vitest";
import type {
  DatasetExampleId,
  EvaluationResult,
  EvaluationResultId,
  EvaluationRunId,
  MetricResult,
} from "../../../domain/evaluation";
import { computeFailedCases } from "../failed-cases";

function metric(overrides: Partial<MetricResult> & Pick<MetricResult, "metric" | "score" | "passed">): MetricResult {
  return { category: "overall", ...overrides };
}

function result(exampleId: string, metrics: MetricResult[]): EvaluationResult {
  return {
    id: `res-${exampleId}` as EvaluationResultId,
    runId: "run-1" as EvaluationRunId,
    exampleId: exampleId as DatasetExampleId,
    agentOutput: "output",
    metrics,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

describe("computeFailedCases", () => {
  it("excludes cases where every metric passed", () => {
    const results = [
      result("ex-pass", [metric({ metric: "goal_completion", score: 1, passed: true })]),
    ];

    expect(computeFailedCases(results, 10)).toEqual({ totalFailed: 0, cases: [] });
  });

  it("includes a case if at least one metric failed, worst-average-first", () => {
    const results = [
      result("ex-mild", [
        metric({ metric: "goal_completion", score: 0.9, passed: true }),
        metric({ metric: "argument_correctness", score: 0.6, passed: false }),
      ]),
      result("ex-bad", [metric({ metric: "goal_completion", score: 0.1, passed: false })]),
      result("ex-ok", [metric({ metric: "goal_completion", score: 1, passed: true })]),
    ];

    const { totalFailed, cases } = computeFailedCases(results, 10);

    expect(totalFailed).toBe(2);
    expect(cases.map((c) => c.exampleId)).toEqual(["ex-bad", "ex-mild"]);
    expect(cases[0]?.failingMetrics.map((m) => m.metric)).toEqual(["goal_completion"]);
  });

  it("caps the returned cases at limit but still reports the true total", () => {
    const results = Array.from({ length: 5 }, (_, i) =>
      result(`ex-${i}`, [metric({ metric: "goal_completion", score: i / 10, passed: false })]),
    );

    const { totalFailed, cases } = computeFailedCases(results, 2);

    expect(totalFailed).toBe(5);
    expect(cases).toHaveLength(2);
  });
});
