import type { Dataset, DatasetId } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export class SetCurrentDatasetVersionUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(datasetId: DatasetId, versionId: string): Promise<Dataset> {
    const dataset = await this.repository.findDatasetById(datasetId);
    if (!dataset) throw new DatasetNotFoundError(datasetId);

    const versions = await this.repository.listVersions(datasetId);
    const target = versions.find((version) => version.id === versionId);
    if (!target) {
      throw new Error(`Version not found for dataset: ${versionId}`);
    }

    const updated: Dataset = {
      ...dataset,
      currentVersionId: versionId,
      updatedAt: new Date(),
    };
    await this.repository.saveDataset(updated);
    return updated;
  }
}
