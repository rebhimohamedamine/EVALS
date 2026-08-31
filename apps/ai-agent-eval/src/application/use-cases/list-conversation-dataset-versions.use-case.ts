import type { ConversationDatasetId } from "../../domain/conversation-eval";
import type { ConversationDatasetVersionRecord } from "../../domain/dataset-version-record";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export class ListConversationDatasetVersionsUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(datasetId: ConversationDatasetId): Promise<{
    datasetId: ConversationDatasetId;
    currentVersionId: string | null;
    versions: ConversationDatasetVersionRecord[];
  }> {
    const dataset = await this.repository.findDatasetById(datasetId);
    if (!dataset) throw new ConversationDatasetNotFoundError(datasetId);

    const versions = await this.repository.listVersions(datasetId);
    return {
      datasetId,
      currentVersionId: dataset.currentVersionId,
      versions: versions.sort((left, right) => left.versionNumber - right.versionNumber),
    };
  }
}
