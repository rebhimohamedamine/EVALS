import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
  ConversationExampleId,
} from "../conversation-eval";
import type { ConversationDatasetVersionRecord } from "../dataset-version-record";

export interface ConversationDatasetRepository {
  saveDataset(dataset: ConversationDataset): Promise<void>;
  findDatasetById(id: ConversationDatasetId): Promise<ConversationDataset | null>;
  // accessibleProjectIds restricts the "no explicit projectId" case to the
  // caller's own accessible projects (see AuthService.listAccessibleProjectIds)
  // instead of every project's datasets. undefined = no restriction
  // requested (internal/system callers); null = identity is unrestricted.
  listDatasets(projectId?: string, accessibleProjectIds?: string[] | null): Promise<ConversationDataset[]>;
  listExampleCounts(
    datasetIds?: ConversationDatasetId[],
  ): Promise<Map<ConversationDatasetId, number>>;
  saveExamples(examples: ConversationExample[]): Promise<void>;
  listExamples(datasetId: ConversationDatasetId): Promise<ConversationExample[]>;
  findExampleById(id: ConversationExampleId): Promise<ConversationExample | null>;
  saveVersion(version: ConversationDatasetVersionRecord): Promise<void>;
  listVersions(datasetId: ConversationDatasetId): Promise<ConversationDatasetVersionRecord[]>;
  countExamplesByVersionId(
    datasetId: ConversationDatasetId,
    versionId: string,
  ): Promise<number>;
}
