import { describe, expect, it } from "vitest";
import {
  EMPTY_METRICS_CONFIG,
  type DatasetExample,
  type DatasetExampleId,
  type DatasetId,
} from "../../domain/evaluation";
import { CaseMetricScorer } from "../case-metric-scorer";
import type {
  JudgeResponse,
  LLMJudgeClient,
} from "../use-cases/judge-interaction.use-case";

function buildExample(
  goldenOutput: string,
  metadata: Record<string, unknown> = {},
): DatasetExample {
  return {
    id: "example-1" as DatasetExampleId,
    datasetId: "dataset-1" as DatasetId,
    versionId: null,
    input: "How many active widgets are there?",
    output: null,
    context: null,
    goldenOutput,
    metadata,
    createdAt: new Date(0),
  };
}

class RoutingJudgeClient implements LLMJudgeClient {
  calls: Array<Parameters<LLMJudgeClient["judge"]>[0]> = [];

  async judge(
    input: Parameters<LLMJudgeClient["judge"]>[0],
  ): Promise<JudgeResponse> {
    this.calls.push(input);
    const metricName =
      input.rubric.taskType === "query_decomposition"
        ? "query_decomposition_score"
        : input.rubric.metrics[0]?.name ?? "faithfulness";
    return {
      model: "test-judge",
      overallConfidence: 0.9,
      metrics: [
        {
          metricName,
          score: metricName === "faithfulness" ? 0.9 : 0.8,
          label: "pass",
          reason: "covered by the test rubric",
        },
      ],
    };
  }
}

describe("CaseMetricScorer", () => {
  it("extracts artifacts before executing resolved SQL metrics", async () => {
    const sql = "SELECT COUNT(*) FROM widgets WHERE status = 'active'";
    const scorer = new CaseMetricScorer();

    const result = await scorer.score({
      example: buildExample(sql),
      goldenOutput: sql,
      agentOutput: `The query is:\n\`\`\`sql\n${sql}\n\`\`\``,
      metrics: {
        ...EMPTY_METRICS_CONFIG,
        sql: ["sql_normalized_match", "table_retrieval_f1"],
      },
    });

    expect(result.artifacts.sql).toBe(sql);
    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ metric: "sql_normalized_match", score: 1 }),
        expect.objectContaining({ metric: "table_retrieval_f1", score: 1 }),
      ]),
    );
  });

  it("uses the same judge for registry and overlay metrics", async () => {
    const sql = "SELECT COUNT(*) FROM widgets WHERE status = 'active'";
    const judgeClient = new RoutingJudgeClient();
    const scorer = new CaseMetricScorer(judgeClient);

    const result = await scorer.score({
      example: buildExample(sql, {
        subSqlSteps: ["Filter active widgets", "Count matching rows"],
      }),
      goldenOutput: sql,
      agentOutput: sql,
      metrics: {
        ...EMPTY_METRICS_CONFIG,
        sql: ["query_decomposition_score"],
        span: ["faithfulness"],
      },
      trace: {
        finalOutput: sql,
        expectedOutput: sql,
        spans: [
          {
            name: "generate-sql",
            component: "llm",
            input: "How many active widgets are there?",
            output: sql,
            expectedOutput: sql,
          },
        ],
      },
    });

    expect(result.metrics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          metric: "query_decomposition_score",
          score: 0.8,
        }),
        expect.objectContaining({ metric: "faithfulness", score: 0.9 }),
      ]),
    );
    expect(judgeClient.calls.map((call) => call.rubric.taskType)).toEqual([
      "query_decomposition",
      "span_evaluation",
    ]);
  });

  it("omits LLM and evidence metrics that cannot be scored", async () => {
    const scorer = new CaseMetricScorer();
    const example = buildExample("expected answer");

    const result = await scorer.score({
      example,
      goldenOutput: example.goldenOutput,
      agentOutput: "actual answer",
      metrics: {
        ...EMPTY_METRICS_CONFIG,
        span: ["faithfulness", "latency_ms"],
        trace: ["goal_completion"],
      },
    });

    expect(result.metrics).toEqual([]);
  });

});
