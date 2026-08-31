import type {
  ConversationDataset,
  ConversationDatasetId,
} from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export class SetCurrentConversationDatasetVersionUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(
    datasetId: ConversationDatasetId,
    versionId: string,
  ): Promise<ConversationDataset> {
    const dataset = await this.repository.findDatasetById(datasetId);
    if (!dataset) throw new ConversationDatasetNotFoundError(datasetId);

    const versions = await this.repository.listVersions(datasetId);
    const target = versions.find((version) => version.id === versionId);
    if (!target) {
      throw new Error(`Version not found for conversation dataset: ${versionId}`);
    }

    const updated: ConversationDataset = {
      ...dataset,
      currentVersionId: versionId,
      updatedAt: new Date(),
    };
    await this.repository.saveDataset(updated);
    return updated;
  }
}
