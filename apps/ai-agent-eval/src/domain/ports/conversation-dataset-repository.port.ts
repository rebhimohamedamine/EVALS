import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
  ConversationExampleId,
} from "../conversation-eval";

export interface ConversationDatasetRepository {
  saveDataset(dataset: ConversationDataset): Promise<void>;
  findDatasetById(id: ConversationDatasetId): Promise<ConversationDataset | null>;
  listDatasets(projectId?: string): Promise<ConversationDataset[]>;
  listExampleCounts(): Promise<Map<ConversationDatasetId, number>>;
  saveExamples(examples: ConversationExample[]): Promise<void>;
  listExamples(datasetId: ConversationDatasetId): Promise<ConversationExample[]>;
  findExampleById(id: ConversationExampleId): Promise<ConversationExample | null>;
}
