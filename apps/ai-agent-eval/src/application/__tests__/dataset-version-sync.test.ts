import { describe, expect, it } from "vitest";

import { syncDatasetVersionsAfterUpload } from "../dataset-version-sync";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import {
  createDataset,
  createDatasetExample,
  type Dataset,
  type DatasetExample,
  type DatasetId,
} from "../../domain/evaluation";

function makeRepository(seed: {
  dataset: Dataset;
  examples?: DatasetExample[];
}): DatasetRepository {
  const datasets = new Map<DatasetId, Dataset>([[seed.dataset.id, seed.dataset]]);
  const examples = new Map<DatasetId, DatasetExample[]>(
    seed.examples ? [[seed.dataset.id, seed.examples]] : [],
  );
  const versions: Array<{
    id: string;
    datasetId: DatasetId;
    versionNumber: number;
    label: string;
    exampleCount: number;
    createdAt: Date;
  }> = [];

  return {
    saveDataset: async (dataset) => {
      datasets.set(dataset.id, dataset);
    },
    findDatasetById: async (id) => datasets.get(id) ?? null,
    listDatasets: async () => Array.from(datasets.values()),
    listExampleCounts: async () => new Map(),
    saveExamples: async (rows) => {
      const datasetId = rows[0]?.datasetId ?? seed.dataset.id;
      const existing = examples.get(datasetId) ?? [];
      examples.set(datasetId, [...existing, ...rows]);
    },
    listExamples: async (datasetId) => examples.get(datasetId) ?? [],
    listExampleIds: async (datasetId) =>
      (examples.get(datasetId) ?? []).map((example) => example.id),
    findExampleById: async () => null,
    deleteExamplesByVersionId: async () => 0,
    saveVersion: async (version) => {
      const existing = versions.find((row) => row.id === version.id);
      if (existing) {
        existing.exampleCount = version.exampleCount;
        existing.label = version.label;
        return;
      }
      versions.push({ ...version });
    },
    listVersions: async (datasetId) =>
      versions
        .filter((version) => version.datasetId === datasetId)
        .map((version) => ({ ...version })),
    countExamplesByVersionId: async (datasetId, versionId) =>
      (examples.get(datasetId) ?? []).filter((example) => example.versionId === versionId)
        .length,
  };
}

describe("syncDatasetVersionsAfterUpload", () => {
  it("upserts version rows and points currentVersionId to the latest upload", async () => {
    const dataset = createDataset({ name: "ds", currentVersionId: null });
    const uploaded = [
      createDatasetExample({
        datasetId: dataset.id,
        versionId: `${dataset.id}:v2`,
        input: "q",
        goldenOutput: "a",
      }),
    ];
    const repository = makeRepository({
      dataset,
      examples: uploaded,
    });

    const updated = await syncDatasetVersionsAfterUpload(
      repository,
      dataset.id,
      uploaded,
    );

    expect(updated.currentVersionId).toBe(`${dataset.id}:v2`);
    const versions = await repository.listVersions(dataset.id);
    expect(versions).toHaveLength(1);
    expect(versions[0]?.exampleCount).toBe(1);
    expect(versions[0]?.label).toBe("v2");
  });
});
