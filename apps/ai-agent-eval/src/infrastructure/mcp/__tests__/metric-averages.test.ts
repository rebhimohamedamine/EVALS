import { describe, expect, it } from "vitest";
import type {
  DatasetExampleId,
  EvaluationResult,
  EvaluationResultId,
  EvaluationRunId,
  MetricResult,
} from "../../../domain/evaluation";
import { averageMetricsByName } from "../metric-averages";

function metric(overrides: Partial<MetricResult> & Pick<MetricResult, "metric">): MetricResult {
  return {
    category: "sql",
    score: 1,
    passed: true,
    ...overrides,
  };
}

function result(
  exampleId: string,
  metrics: MetricResult[],
): EvaluationResult {
  return {
    id: `res-${exampleId}` as EvaluationResultId,
    runId: "run-1" as EvaluationRunId,
    exampleId: exampleId as DatasetExampleId,
    agentOutput: "output",
    metrics,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
  };
}

describe("averageMetricsByName", () => {
  it("averages each metric name independently across results", () => {
    const results = [
      result("ex-1", [
        metric({ metric: "sql_exact_match", score: 1 }),
        metric({ metric: "execution_accuracy", score: 0.5 }),
      ]),
      result("ex-2", [
        metric({ metric: "sql_exact_match", score: 0 }),
        metric({ metric: "execution_accuracy", score: 1 }),
      ]),
    ];

    expect(averageMetricsByName(results)).toEqual({
      sql_exact_match: 0.5,
      execution_accuracy: 0.75,
    });
  });

  it("returns an empty object for no results", () => {
    expect(averageMetricsByName([])).toEqual({});
  });

  it("ignores metrics that only appear in some results when averaging others", () => {
    const results = [
      result("ex-1", [metric({ metric: "task_completion", score: 1 })]),
      result("ex-2", [
        metric({ metric: "task_completion", score: 1 }),
        metric({ metric: "faithfulness", score: 0.4 }),
      ]),
    ];

    const averages = averageMetricsByName(results);
    expect(averages.task_completion).toBe(1);
    expect(averages.faithfulness).toBe(0.4);
  });
});
