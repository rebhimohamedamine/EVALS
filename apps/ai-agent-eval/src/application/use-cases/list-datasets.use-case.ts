import type { Dataset } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";

export type DatasetSummary = Dataset & {
  exampleCount: number;
};

export class ListDatasetsUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(
    projectId?: string,
    options: {
      includeExampleCounts?: boolean;
      accessibleProjectIds?: string[] | null;
    } = {},
  ): Promise<DatasetSummary[]> {
    const datasets = await this.repository.listDatasets(projectId, options.accessibleProjectIds);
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
