import { describe, expect, it, vi } from "vitest";
import {
  EMPTY_METRICS_CONFIG,
  type EvaluationMetricsConfig,
} from "../../domain/evaluation";
import type { BirdDatasourceResolverPort } from "../../domain/ports/bird-datasource-resolver.port";
import type {
  SqlExecutionTarget,
  SqlExecutorPort,
} from "../../domain/ports/sql-executor.port";
import { BirdMetricScorer } from "../bird-metric-scorer";

const birdMetrics: EvaluationMetricsConfig = {
  ...EMPTY_METRICS_CONFIG,
  trace: [
    "bird_execution_accuracy",
    "bird_valid_efficiency_score",
    "bird_soft_f1",
    "bird_success_rate",
  ],
};

describe("BirdMetricScorer", () => {
  it("scores result equality, soft F1 and efficiency through ports", async () => {
    const execute = vi.fn(
      async (_target: SqlExecutionTarget, sql: string) => ({
        ok: true as const,
        rows: sql.includes("predicted")
          ? [{ count: 2 }]
          : [{ count: "2" }],
        durationMs: sql.includes("predicted") ? 4 : 9,
      }),
    );
    const scorer = new BirdMetricScorer(
      { execute } satisfies SqlExecutorPort,
      {
        resolveDatabasePath: () => "fixture.sqlite",
      } satisfies BirdDatasourceResolverPort,
    );

    const result = await scorer.score({
      config: birdMetrics,
      candidate: { predictedSql: "SELECT predicted" },
      normalizedInput: {
        question: "How many?",
        groundTruth: "SELECT expected",
        databaseId: "fixture",
      },
      normalizedCase: {},
      expectedOutput: "",
    });

    expect(execute).toHaveBeenCalledTimes(2);
    expect(result.metrics).toHaveLength(4);
    expect(result.metrics.every((metric) => metric.score === 1)).toBe(true);
    expect(
      result.metrics.find(
        (metric) => metric.metric === "bird_execution_accuracy",
      )?.details?.execution,
    ).toBeDefined();
  });

  it("returns scored failures when the datasource cannot be resolved", async () => {
    const execute = vi.fn();
    const scorer = new BirdMetricScorer(
      { execute } satisfies SqlExecutorPort,
      {
        resolveDatabasePath: () => null,
      } satisfies BirdDatasourceResolverPort,
    );

    const result = await scorer.score({
      config: birdMetrics,
      candidate: "SELECT predicted",
      normalizedInput: {
        groundTruth: "SELECT expected",
        databaseId: "missing",
      },
      normalizedCase: {},
      expectedOutput: "",
    });

    expect(execute).not.toHaveBeenCalled();
    expect(result.metrics.every((metric) => metric.score === 0)).toBe(true);
    expect(result.metrics[0]?.detail).toBe(
      "Missing BIRD database for missing.",
    );
  });
});
