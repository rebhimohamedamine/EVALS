import type { Dataset } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";

export type DatasetSummary = Dataset & {
  exampleCount: number;
};

export class ListDatasetsUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(projectId?: string): Promise<DatasetSummary[]> {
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
