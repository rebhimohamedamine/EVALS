import type { DatasetId } from "../../domain/evaluation";
import type { DatasetVersionRecord } from "../../domain/dataset-version-record";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";

export class ListDatasetVersionsUseCase {
  constructor(private readonly repository: DatasetRepository) {}

  async execute(datasetId: DatasetId): Promise<{
    datasetId: DatasetId;
    currentVersionId: string | null;
    versions: DatasetVersionRecord[];
  }> {
    const dataset = await this.repository.findDatasetById(datasetId);
    if (!dataset) throw new DatasetNotFoundError(datasetId);

    const versions = await this.repository.listVersions(datasetId);
    return {
      datasetId,
      currentVersionId: dataset.currentVersionId,
      versions: versions.sort((left, right) => left.versionNumber - right.versionNumber),
    };
  }
}
