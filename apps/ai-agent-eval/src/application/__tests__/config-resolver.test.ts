import { describe, expect, it } from "vitest";
import {
  EMPTY_METRICS_CONFIG,
  type DatasetExample,
  type DatasetExampleId,
  type DatasetId,
} from "../../domain/evaluation";
import { CaseMetricScorer } from "../case-metric-scorer";
import { resolveRunConfig } from "../config-resolver";
import { BirdMetricScorer } from "../bird-metric-scorer";

const example: DatasetExample = {
  id: "example-1" as DatasetExampleId,
  datasetId: "dataset-1" as DatasetId,
  versionId: null,
  input: "query",
  output: null,
  context: null,
  goldenOutput: "SELECT 1",
  metadata: {},
  createdAt: new Date(0),
};

describe("resolveRunConfig", () => {
  it("resolves benchmark packs into category-aware metrics", () => {
    const bird = resolveRunConfig({
      legacyMetrics: EMPTY_METRICS_CONFIG,
      benchmarkId: "bird",
      metricPacks: ["sql-fine-grained"],
    });
    expect(bird.metricConfig.sql).toEqual([
      "execution_accuracy",
      "table_retrieval_f1",
      "column_mapping_f1",
      "join_key_f1",
      "predicate_f1",
      "query_decomposition_score",
    ]);
    expect(bird.metricConfig.trace).toEqual([]);
    expect(bird.extractors).toContain("sql");

    const spider2 = resolveRunConfig({
      legacyMetrics: EMPTY_METRICS_CONFIG,
      benchmarkId: "spider2-lite",
    });
    expect(spider2.metricConfig.sql).toEqual([
      "sql_exact_match",
      "sql_normalized_match",
    ]);
    expect(spider2.metricConfig.sql).not.toContain("execution_accuracy");
  });

  it("resolves profiles and their packs", () => {
    const config = resolveRunConfig({
      legacyMetrics: EMPTY_METRICS_CONFIG,
      profileId: "comprehensive",
    });

    expect(config.metricConfig.span).toEqual(["faithfulness"]);
    expect(config.metricConfig.trace).toEqual(["goal_completion"]);
    expect(config.extractors).toEqual(
      expect.arrayContaining(["sql", "finalAnswer", "toolCalls"]),
    );
  });

  it("makes metric packs drive CaseMetricScorer execution", async () => {
    const scorer = new CaseMetricScorer();
    const result = await scorer.score({
      example,
      goldenOutput: "SELECT 1",
      agentOutput: "SELECT 1",
      metrics: EMPTY_METRICS_CONFIG,
      metricPacks: ["sql-text-match"],
    });

    expect(result.metrics.map((metric) => metric.metric)).toEqual([
      "sql_exact_match",
      "sql_normalized_match",
    ]);
    expect(result.metrics.every((metric) => metric.score === 1)).toBe(true);
  });

  it("routes BIRD benchmark metrics through CaseMetricScorer", async () => {
    const sqlExecutor = {
      execute: async () => ({
        ok: true as const,
        rows: [{ value: 1 }],
        durationMs: 2,
      }),
    };
    const birdScorer = new BirdMetricScorer(sqlExecutor, {
      resolveDatabasePath: () => "fixture.sqlite",
    });
    const scorer = new CaseMetricScorer(undefined, sqlExecutor, birdScorer);

    const result = await scorer.score({
      example: {
        ...example,
        metadata: {
          benchmarkId: "bird",
          databaseId: "fixture",
          sqlitePath: "fixture.sqlite",
          birdGroundTruthSql: "SELECT 1",
        },
      },
      goldenOutput: "SELECT 1",
      agentOutput: "SELECT 1",
      metrics: EMPTY_METRICS_CONFIG,
      metricPacks: ["bird"],
    });

    expect(result.metrics.map((metric) => metric.metric)).toEqual(
      expect.arrayContaining([
        "execution_accuracy",
        "bird_execution_accuracy",
        "bird_valid_efficiency_score",
        "bird_soft_f1",
        "bird_success_rate",
      ]),
    );
  });
});
