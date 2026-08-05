import { describe, expect, it } from "vitest";
import {
  averageQualityScore,
  computeSessionMetrics,
  OVERALL_METRICS,
  SESSION_METRICS,
  SPAN_METRICS,
  SQL_METRICS,
  TRACE_METRICS,
  type MetricResult,
} from "../evaluation";
import { CONVERSATION_METRICS } from "../conversation-eval";
import { MetricRegistry } from "../registries/metric.registry";

describe("metric semantics", () => {
  it("does not count measurements as quality scores", () => {
    const metrics: MetricResult[] = [
      {
        metric: "exact_match",
        category: "overall",
        score: 0,
        passed: false,
        kind: "score",
      },
      {
        metric: "latency_ms",
        category: "span",
        score: 1,
        passed: true,
        kind: "measurement",
        value: 10,
        unit: "ms",
      },
    ];

    expect(averageQualityScore(metrics)).toBe(0);
  });

  it("computes cost per successful trace rather than total session cost", () => {
    const [metric] = computeSessionMetrics({
      session: {
        totalCostUsd: 1.2,
        traces: [
          { finalOutput: "done", failureMode: "none" },
          { finalOutput: "failed", failureMode: "tool_error" },
          { finalOutput: "done", failureMode: "none" },
        ],
      },
      metrics: ["cost_per_success"],
    });

    expect(metric).toMatchObject({
      metric: "cost_per_success",
      kind: "measurement",
      value: 0.6,
      unit: "usd",
    });
  });

  it("only exposes evidence-backed session metrics for conversations", () => {
    expect(CONVERSATION_METRICS).toEqual(SESSION_METRICS);
  });

  it("does not expose removed heuristic or ambiguous IDs", () => {
    const active = new Set<string>([
      ...SQL_METRICS,
      ...OVERALL_METRICS,
      ...SPAN_METRICS,
      ...TRACE_METRICS,
      ...SESSION_METRICS,
    ]);

    for (const removed of [
      "task_completion",
      "sql_columns_match",
      "valid_sql_rate",
      "domain_knowledge_f1",
      "hallucination_rate",
      "failure_recovery",
      "production_reliability",
      "long_session_stability",
    ]) {
      expect(active.has(removed)).toBe(false);
    }

    expect(MetricRegistry.get("sql_execution_valid")).toMatchObject({
      domain: "sql",
      type: "code",
    });
    expect(MetricRegistry.get("execution_accuracy")).toMatchObject({
      domain: "sql",
      type: "code",
    });
  });
});
