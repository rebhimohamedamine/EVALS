import { describe, expect, it } from "vitest";
import {
  createDataset,
  createDatasetExample,
  newEvaluationResultId,
  newEvaluationRunId,
  type Dataset,
  type DatasetExample,
  type EvaluationResult,
  type EvaluationRun,
  type EvaluationRunId,
  type MetricResult,
} from "../../../domain/evaluation";
import type { DatasetRepository } from "../../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../../domain/ports/evaluation-repository.port";
import { CompareVersionsUseCase } from "../compare-versions.use-case";

function scoreMetric(score: number): MetricResult {
  return {
    metric: "exact_match",
    category: "overall",
    score,
    passed: score >= 0.75,
    kind: "score",
  };
}

function result(
  runId: EvaluationRunId,
  exampleId: string,
  score: number,
): EvaluationResult {
  return {
    id: newEvaluationResultId(),
    runId,
    exampleId: exampleId as DatasetExample["id"],
    agentOutput: `output ${score}`,
    metrics: [scoreMetric(score)],
    metadata: {},
    createdAt: new Date(),
  };
}

function run(dataset: Dataset, id: EvaluationRunId): EvaluationRun {
  return {
    id,
    datasetId: dataset.id,
    agentVersion: "v1",
    agentUrl: "http://agent",
    metrics: {
      sql: [],
      chart: [],
      tool: [],
      overall: ["exact_match"],
      span: [],
      trace: [],
      session: [],
    },
    status: "completed",
    errorMessage: null,
    createdAt: new Date(),
    startedAt: new Date(),
    completedAt: new Date(),
  };
}

function buildFixture(scoresA: number[], scoresB: (number | null)[]) {
  const dataset = createDataset({ name: "ds" });
  const examples: DatasetExample[] = scoresA.map((_, i) =>
    createDatasetExample({
      datasetId: dataset.id,
      input: `q${i}`,
      goldenOutput: `a${i}`,
    }),
  );
  const runA = run(dataset, newEvaluationRunId());
  const runB = run(dataset, newEvaluationRunId());
  const resultsA = examples.map((ex, i) => result(runA.id, ex.id, scoresA[i]!));
  const resultsB = examples
    .map((ex, i) =>
      scoresB[i] === null ? null : result(runB.id, ex.id, scoresB[i]!),
    )
    .filter((r): r is EvaluationResult => r !== null);

  const datasetRepo: DatasetRepository = {
    saveDataset: async () => {},
    findDatasetById: async () => dataset,
    listDatasets: async () => [dataset],
    listExampleCounts: async () => new Map(),
    saveExamples: async () => {},
    listExamples: async () => examples,
    listExampleIds: async () => examples.map((e) => e.id),
    findExampleById: async (id) => examples.find((e) => e.id === id) ?? null,
    deleteExamplesByVersionId: async () => 0,
    saveVersion: async () => {},
    listVersions: async () => [],
    countExamplesByVersionId: async () => 0,
  };
  const runsById = new Map([
    [runA.id, runA],
    [runB.id, runB],
  ]);
  const resultsByRun = new Map([
    [runA.id, resultsA],
    [runB.id, resultsB],
  ]);
  const evalRepo: EvaluationRepository = {
    saveRun: async () => {},
    updateRun: async () => {},
    findRunById: async (id) => runsById.get(id) ?? null,
    listRuns: async () => [runA, runB],
    saveResult: async () => {},
    listResults: async (id) => resultsByRun.get(id) ?? [],
    listResultExampleIds: async (id) =>
      (resultsByRun.get(id) ?? []).map((result) => result.exampleId),
    updateRunStatus: async () => {},
  };

  return { dataset, runA, runB, datasetRepo, evalRepo };
}

describe("CompareVersionsUseCase stats", () => {
  it("flags a significant regression with a bootstrap CI below zero", async () => {
    const { runA, runB, datasetRepo, evalRepo } = buildFixture(
      Array.from({ length: 30 }, () => 0.9),
      Array.from({ length: 30 }, () => 0.4),
    );
    const useCase = new CompareVersionsUseCase(datasetRepo, evalRepo);

    const out = await useCase.execute({ runIdA: runA.id, runIdB: runB.id });

    expect(out.stats.nPaired).toBe(30);
    expect(out.stats.significant).toBe(true);
    expect(out.stats.direction).toBe("regressed");
    expect(out.stats.bootstrapCI!.hi).toBeLessThan(0);
    expect(out.diagnostics.conclusion).toContain("Significant regression");
  });

  it("counts incomplete B as missing_b instead of a fake regression", async () => {
    const { runA, runB, datasetRepo, evalRepo } = buildFixture(
      [0.8, 0.8, 0.8, 0.8],
      [0.8, 0.8, null, null],
    );
    const useCase = new CompareVersionsUseCase(datasetRepo, evalRepo);

    const out = await useCase.execute({ runIdA: runA.id, runIdB: runB.id });

    expect(out.stats.nPaired).toBe(2);
    expect(out.stats.nMissingB).toBe(2);
    expect(out.stats.significant).toBe(false);
    const missing = out.cases.filter((c) => c.pairStatus === "missing_b");
    expect(missing).toHaveLength(2);
  });
});
