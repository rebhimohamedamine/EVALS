import type {
  ConversationDataset,
  ConversationDatasetId,
  ConversationExample,
} from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";
import { ConversationDatasetNotFoundError } from "../evaluation-errors";

export type GetConversationDatasetResult = {
  dataset: ConversationDataset;
  examples: ConversationExample[];
};

export class GetConversationDatasetUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(id: ConversationDatasetId): Promise<GetConversationDatasetResult> {
    const dataset = await this.repository.findDatasetById(id);
    if (!dataset) throw new ConversationDatasetNotFoundError(id);
    const examples = await this.repository.listExamples(id);
    return { dataset, examples };
  }
}

