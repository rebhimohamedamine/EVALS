import type { ConversationDataset } from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";

export class ListConversationDatasetsUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(projectId?: string): Promise<ConversationDataset[]> {
    return this.repository.listDatasets(projectId);
  }
}
