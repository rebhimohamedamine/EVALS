import type { Dataset, DatasetId } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export type UpdateDatasetSourceMetadataCommand = {
  datasetId: DatasetId;
  sourceMetadata: Record<string, unknown>;
};

export class UpdateDatasetSourceMetadataUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(command: UpdateDatasetSourceMetadataCommand): Promise<Dataset> {
    const dataset = await this.repository.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);

    const updated: Dataset = {
      ...dataset,
      sourceMetadata: command.sourceMetadata,
      updatedAt: new Date(),
    };
    await this.repository.saveDataset(updated);
    return updated;
  }
}
