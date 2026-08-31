import {
  datasetVersionLabel,
  parseDatasetVersionNumber,
  type DatasetVersionRecord,
} from "../domain/dataset-version-record";
import type { Dataset, DatasetExample, DatasetId } from "../domain/evaluation";
import type { DatasetRepository } from "../domain/ports/dataset-repository.port";

function uniqueVersionIds(examples: DatasetExample[]): string[] {
  const ids = new Set<string>();
  for (const example of examples) {
    if (example.versionId) ids.add(example.versionId);
  }
  return Array.from(ids);
}

export async function syncDatasetVersionsAfterUpload(
  repository: DatasetRepository,
  datasetId: DatasetId,
  uploadedExamples: DatasetExample[],
): Promise<Dataset> {
  const dataset = await repository.findDatasetById(datasetId);
  if (!dataset) {
    throw new Error(`Dataset not found: ${datasetId}`);
  }

  const versionIds = uniqueVersionIds(uploadedExamples);
  if (versionIds.length === 0) {
    return dataset;
  }

  for (const versionId of versionIds) {
    const exampleCount = await repository.countExamplesByVersionId(datasetId, versionId);
    const versionNumber = parseDatasetVersionNumber(versionId) ?? 1;
    const record: DatasetVersionRecord = {
      id: versionId,
      datasetId,
      versionNumber,
      label: datasetVersionLabel(versionNumber),
      exampleCount,
      createdAt: new Date(),
    };
    await repository.saveVersion(record);
  }

  const versions = await repository.listVersions(datasetId);
  const latest = versions.sort((left, right) => left.versionNumber - right.versionNumber).at(-1);
  if (!latest) {
    return dataset;
  }

  const updated: Dataset = {
    ...dataset,
    currentVersionId: latest.id,
    updatedAt: new Date(),
  };
  await repository.saveDataset(updated);
  return updated;
}
