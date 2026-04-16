import type {
  DatasetId,
  EvaluationMetricsConfig,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import { DatasetNotFoundError } from "../evaluation-errors";
import {
  assessDatasetQuality,
  type DatasetQualityReport,
} from "../eval-dataset-quality";

export type AssessDatasetQualityCommand = {
  datasetId: DatasetId;
  metrics: Partial<EvaluationMetricsConfig>;
};

export class AssessDatasetQualityUseCase {
  constructor(private readonly datasetRepo: DatasetRepository) {}

  async execute(
    command: AssessDatasetQualityCommand,
  ): Promise<DatasetQualityReport> {
    const dataset = await this.datasetRepo.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);
    const examples = await this.datasetRepo.listExamples(command.datasetId);
    return assessDatasetQuality(examples, command.metrics);
  }
}
