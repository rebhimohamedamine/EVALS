import { createDataset } from "../../domain/evaluation";
import type { Dataset, DatasetSourceType } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";

export type CreateDatasetCommand = {
  projectId?: string;
  name: string;
  description?: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: Record<string, unknown>;
  currentVersionId?: string | null;
};

export class CreateDatasetUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(command: CreateDatasetCommand): Promise<Dataset> {
    const dataset = createDataset(command);
    await this.repository.saveDataset(dataset);
    return dataset;
  }
}
