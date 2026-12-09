import type { ConversationDataset } from "../../domain/conversation-eval";
import type { ConversationDatasetRepository } from "../../domain/ports/conversation-dataset-repository.port";

export type ConversationDatasetSummary = ConversationDataset & {
  exampleCount: number;
};

export class ListConversationDatasetsUseCase {
  constructor(private readonly repository: ConversationDatasetRepository) {}

  async execute(
    projectId?: string,
    accessibleProjectIds?: string[] | null,
    options: { includeExampleCounts?: boolean } = {},
  ): Promise<ConversationDatasetSummary[]> {
    const datasets = await this.repository.listDatasets(projectId, accessibleProjectIds);
    if (options.includeExampleCounts === false) {
      return datasets.map((dataset) => ({
        ...dataset,
        exampleCount: 0,
      }));
    }

    const exampleCounts = await this.repository
      .listExampleCounts(datasets.map((dataset) => dataset.id))
      .catch((error) => {
      if (error instanceof Error && error.name === "DatabaseConnectivityError") {
        return new Map();
      }
      throw error;
    });

    return datasets.map((dataset) => ({
      ...dataset,
      exampleCount: exampleCounts.get(dataset.id) ?? 0,
    }));
  }
}
