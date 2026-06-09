import type { ConversationDataset } from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";

export type ConversationDatasetSummary = ConversationDataset & {
  exampleCount: number;
};

export class ListConversationDatasetsUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(projectId?: string): Promise<ConversationDatasetSummary[]> {
    const [datasets, exampleCounts] = await Promise.all([
      this.repository.listDatasets(projectId),
      this.repository.listExampleCounts(),
    ]);

    return datasets.map((dataset) => ({
      ...dataset,
      exampleCount: exampleCounts.get(dataset.id) ?? 0,
    }));
  }
}
