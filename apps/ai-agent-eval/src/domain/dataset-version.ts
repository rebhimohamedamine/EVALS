import type { Dataset, DatasetExample } from "./evaluation";
import type {
  ConversationDataset,
  ConversationExample,
} from "./conversation-eval";

const METADATA_VERSION_KEY = "__datasetVersion";
const METADATA_VERSION_ID_KEY = "__datasetVersionId";

function readMetadataNumber(
  metadata: Record<string, unknown> | undefined,
  key: string,
): number | null {
  const value = metadata?.[key];
  const parsed = typeof value === "number" ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function readMetadataString(
  metadata: Record<string, unknown> | undefined,
  key: string,
): string | null {
  const value = metadata?.[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function readExampleVersionId(example: DatasetExample | ConversationExample): string | null {
  if (example.versionId) return example.versionId;
  const fromMetadata = readMetadataString(example.metadata, METADATA_VERSION_ID_KEY);
  if (fromMetadata) return fromMetadata;
  const versionNumber = readMetadataNumber(example.metadata, METADATA_VERSION_KEY);
  return versionNumber ? `v${versionNumber}` : null;
}

function latestVersionIdFromExamples(
  examples: Array<DatasetExample | ConversationExample>,
): string | null {
  let latestNumber = 0;
  let latestId: string | null = null;

  for (const example of examples) {
    const versionId = readExampleVersionId(example);
    if (!versionId) continue;
    const versionNumber = readMetadataNumber(example.metadata, METADATA_VERSION_KEY);
    const parsed =
      versionNumber ?? Number(versionId.match(/:v(\d+)$/)?.[1] ?? Number.NaN);
    if (Number.isFinite(parsed) && parsed >= latestNumber) {
      latestNumber = parsed;
      latestId = versionId;
    }
  }

  return latestId;
}

/**
 * listExamples(datasetId) filters only by dataset id, never by version — every
 * re-upload leaves prior rows in place. currentVersionId distinguishes the
 * dataset "right now" from history. When null, fall back to the highest embedded
 * version marker on examples, or return all rows if none exist.
 */
export function filterToCurrentVersion(
  dataset: Dataset,
  examples: DatasetExample[],
): DatasetExample[] {
  if (dataset.currentVersionId) {
    return examples.filter(
      (example) => readExampleVersionId(example) === dataset.currentVersionId,
    );
  }

  const latestId = latestVersionIdFromExamples(examples);
  if (!latestId) return examples;
  return examples.filter((example) => readExampleVersionId(example) === latestId);
}

export function filterConversationExamplesToCurrentVersion(
  dataset: ConversationDataset,
  examples: ConversationExample[],
): ConversationExample[] {
  if (dataset.currentVersionId) {
    return examples.filter(
      (example) => readExampleVersionId(example) === dataset.currentVersionId,
    );
  }

  const latestId = latestVersionIdFromExamples(examples);
  if (!latestId) return examples;
  return examples.filter((example) => readExampleVersionId(example) === latestId);
}
