import {
  datasetVersionLabel,
  parseDatasetVersionNumber,
  type ConversationDatasetVersionRecord,
} from "../domain/dataset-version-record";
import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
} from "../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../domain/ports/conversation-dataset-repository.port";

function uniqueVersionIds(examples: ConversationExample[]): string[] {
  const ids = new Set<string>();
  for (const example of examples) {
    if (example.versionId) ids.add(example.versionId);
  }
  return Array.from(ids);
}

export async function syncConversationVersionsAfterUpload(
  repository: ConversationDatasetRepository,
  datasetId: ConversationDatasetId,
  uploadedExamples: ConversationExample[],
): Promise<ConversationDataset> {
  const dataset = await repository.findDatasetById(datasetId);
  if (!dataset) {
    throw new Error(`Conversation dataset not found: ${datasetId}`);
  }

  const versionIds = uniqueVersionIds(uploadedExamples);
  if (versionIds.length === 0) {
    return dataset;
  }

  for (const versionId of versionIds) {
    const exampleCount = await repository.countExamplesByVersionId(datasetId, versionId);
    const versionNumber = parseDatasetVersionNumber(versionId) ?? 1;
    const record: ConversationDatasetVersionRecord = {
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

  const updated: ConversationDataset = {
    ...dataset,
    currentVersionId: latest.id,
    updatedAt: new Date(),
  };
  await repository.saveDataset(updated);
  return updated;
}
