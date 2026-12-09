import { describe, expect, it, vi } from "vitest";
import { AddRunCasesToDatasetUseCase } from "../use-cases/add-run-cases-to-dataset.use-case";
import { UploadExamplesUseCase } from "../use-cases/upload-examples.use-case";
import {
  createDataset,
  createDatasetExample,
  createEvaluationRun,
} from "../../domain/evaluation";
import type {
  Dataset,
  DatasetExample,
  EvaluationResult,
  EvaluationRunId,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import {
  DatasetNotFoundError,
  EvaluationRunNotFoundError,
} from "../evaluation-errors";

function buildFixture() {
  const source = createDataset({
    projectId: "p1",
    name: "BIRD mini",
    sourceType: "benchmark",
    sourceMetadata: { benchmarkId: "bird-mini" },
  });
  const example = createDatasetExample({
    datasetId: source.id,
    input: "How many schools?",
    goldenOutput: "SELECT COUNT(*) FROM schools",
    metadata: {
      birdDbId: "california_schools",
      sqlitePath: "/data/bird/california_schools/california_schools.sqlite",
      duckdbPath: "/data/bird/california_schools/california_schools.duckdb",
    },
  });
  const otherExample = createDatasetExample({
    datasetId: source.id,
    input: "Not selected",
    goldenOutput: "SELECT 1",
  });
  const run = createEvaluationRun({
    datasetId: source.id,
    agentVersion: "agent-v3",
    agentUrl: "http://agent",
    metrics: {},
  });
  const result: EvaluationResult = {
    id: "result-1" as EvaluationResult["id"],
    runId: run.id,
    exampleId: example.id,
    agentOutput: "SELECT COUNT(*) FROM schools WHERE 1",
    metrics: [],
    createdAt: new Date(),
  };

  const datasets = new Map<string, Dataset>([[source.id, source]]);
  const saved: DatasetExample[] = [];

  const datasetRepository = {
    findDatasetById: vi.fn(async (id: string) => datasets.get(id) ?? null),
    saveDataset: vi.fn(async (dataset: Dataset) => {
      datasets.set(dataset.id, dataset);
    }),
    listExamples: vi.fn(async (datasetId: string, ids?: string[]) => {
      if (datasetId === source.id) {
        return [example, otherExample].filter(
          (e) => !ids || ids.includes(e.id),
        );
      }
      return saved.filter((e) => e.datasetId === datasetId);
    }),
    saveExamples: vi.fn(async (examples: DatasetExample[]) => {
      saved.push(...examples);
    }),
    listVersions: vi.fn(async () => []),
    saveVersion: vi.fn(async () => undefined),
  } as unknown as DatasetRepository;

  const evaluationRepository = {
    findRunById: vi.fn(async (id: EvaluationRunId) =>
      id === run.id ? run : null,
    ),
    listResults: vi.fn(async () => [result]),
  } as unknown as EvaluationRepository;

  const useCase = new AddRunCasesToDatasetUseCase(
    datasetRepository,
    evaluationRepository,
    new UploadExamplesUseCase(datasetRepository),
  );

  return { useCase, source, example, otherExample, run, saved, datasets };
}

describe("AddRunCasesToDatasetUseCase", () => {
  it("copies input, agent output, expected output and benchmark paths into a new dataset", async () => {
    const { useCase, source, example, run, saved } = buildFixture();

    const outcome = await useCase.execute({
      runId: run.id,
      exampleIds: [example.id],
      target: { newDataset: { name: "Failed cases" } },
    });

    expect(outcome.dataset.name).toBe("Failed cases");
    expect(outcome.dataset.projectId).toBe("p1");
    expect(outcome.dataset.sourceType).toBe("benchmark");
    expect(outcome.dataset.sourceMetadata).toEqual({
      benchmarkId: "bird-mini",
    });
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({
      datasetId: outcome.dataset.id,
      input: "How many schools?",
      output: "SELECT COUNT(*) FROM schools WHERE 1",
      goldenOutput: "SELECT COUNT(*) FROM schools",
      metadata: {
        birdDbId: "california_schools",
        sqlitePath: "/data/bird/california_schools/california_schools.sqlite",
        duckdbPath: "/data/bird/california_schools/california_schools.duckdb",
        sourceRunId: run.id,
        sourceDatasetId: source.id,
        sourceExampleId: example.id,
        sourceAgentVersion: "agent-v3",
      },
    });
    expect(outcome.skippedExampleIds).toEqual([]);
  });

  it("adds to an existing dataset and reports example ids with no result", async () => {
    const { useCase, example, otherExample, run, source, saved } =
      buildFixture();

    const outcome = await useCase.execute({
      runId: run.id,
      exampleIds: [example.id, otherExample.id],
      target: { datasetId: source.id },
    });

    expect(outcome.examples).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(outcome.skippedExampleIds).toEqual([otherExample.id]);
  });

  it("copies every scored case of the run when no example ids are given", async () => {
    const { useCase, run, source, saved } = buildFixture();

    const outcome = await useCase.execute({
      runId: run.id,
      target: { datasetId: source.id },
    });

    expect(outcome.examples).toHaveLength(1);
    expect(saved).toHaveLength(1);
    expect(outcome.skippedExampleIds).toEqual([]);
  });

  it("throws when the run or the target dataset does not exist", async () => {
    const { useCase, example, run } = buildFixture();

    await expect(
      useCase.execute({
        runId: "missing" as EvaluationRunId,
        exampleIds: [example.id],
        target: { newDataset: { name: "x" } },
      }),
    ).rejects.toBeInstanceOf(EvaluationRunNotFoundError);

    await expect(
      useCase.execute({
        runId: run.id,
        exampleIds: [example.id],
        target: { datasetId: "missing" as Dataset["id"] },
      }),
    ).rejects.toBeInstanceOf(DatasetNotFoundError);
  });
});
