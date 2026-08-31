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
import { completeMetricsConfig } from "../benchmark-metric-config";
import { resolveRunConfig } from "../config-resolver";
import { filterToCurrentVersion } from "../../domain/dataset-version";

export type AssessDatasetQualityCommand = {
  datasetId: DatasetId;
  metrics: Partial<EvaluationMetricsConfig>;
  metricPacks?: string[];
  profileId?: string;
  benchmarkId?: string;
};

export class AssessDatasetQualityUseCase {
  constructor(private readonly datasetRepo: DatasetRepository) {}

  async execute(
    command: AssessDatasetQualityCommand,
  ): Promise<DatasetQualityReport> {
    const dataset = await this.datasetRepo.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);
    const sourceBenchmarkId = dataset.sourceMetadata["benchmarkId"];
    const benchmarkId =
      command.benchmarkId ??
      (typeof sourceBenchmarkId === "string" ? sourceBenchmarkId : undefined);
    const resolved = resolveRunConfig({
      legacyMetrics: completeMetricsConfig(command.metrics),
      ...(command.metricPacks ? { metricPacks: command.metricPacks } : {}),
      ...(command.profileId ? { profileId: command.profileId } : {}),
      ...(benchmarkId ? { benchmarkId } : {}),
    });
    const allExamples = await this.datasetRepo.listExamples(command.datasetId);
    const examples = filterToCurrentVersion(dataset, allExamples);
    return assessDatasetQuality(examples, resolved.metricConfig);
  }
}
