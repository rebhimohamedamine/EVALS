import { createConversationDataset } from "../../domain/conversation-eval";
import type { ConversationDataset } from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";

export type CreateConversationDatasetCommand = {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: "manual" | "synthetic" | "benchmark";
  sourceMetadata?: Record<string, unknown>;
};

export class CreateConversationDatasetUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(
    command: CreateConversationDatasetCommand,
  ): Promise<ConversationDataset> {
    const dataset = createConversationDataset(command);
    await this.repository.saveDataset(dataset);
    return dataset;
  }
}
