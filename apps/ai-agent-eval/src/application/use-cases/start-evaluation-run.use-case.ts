import { createEvaluationRun } from "../../domain/evaluation";
import type {
  EvaluationRun,
  DatasetId,
  EvaluationMetricsConfig,
  EvaluationRunSourceCommand,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import {
  DatasetNotFoundError,
  DatasetQualityGateError,
} from "../evaluation-errors";
import { assessDatasetQuality } from "../eval-dataset-quality";
import { completeMetricsConfig } from "../benchmark-metric-config";
import { resolveRunConfig } from "../config-resolver";
import { filterToCurrentVersion } from "../../domain/dataset-version";

export type StartEvaluationRunCommand = {
  datasetId: DatasetId;
  agentVersion: string;
  agentUrl: string;
  metrics: Partial<EvaluationMetricsConfig>;
  metricPacks?: string[];
  profileId?: string;
  benchmarkId?: string;
  sourceCommand?: EvaluationRunSourceCommand;
};

export class StartEvaluationRunUseCase {
  constructor(
    private readonly datasetRepo: DatasetRepository,
    private readonly evalRepo: EvaluationRepository,
  ) {}

  async execute(command: StartEvaluationRunCommand): Promise<EvaluationRun> {
    const dataset = await this.datasetRepo.findDatasetById(command.datasetId);
    if (!dataset) throw new DatasetNotFoundError(command.datasetId);
    const sourceBenchmarkId = dataset.sourceMetadata["benchmarkId"];
    const benchmarkId =
      command.benchmarkId ??
      (typeof sourceBenchmarkId === "string" ? sourceBenchmarkId : undefined);
    const resolved = resolveRunConfig({
      legacyMetrics: completeMetricsConfig(command.metrics),
      metricPacks: command.metricPacks,
      profileId: command.profileId,
      benchmarkId,
    });
    const allExamples = await this.datasetRepo.listExamples(command.datasetId);
    const examples = filterToCurrentVersion(dataset, allExamples);
    const qualityReport = assessDatasetQuality(examples, resolved.metricConfig);
    if (!qualityReport.ok) throw new DatasetQualityGateError(qualityReport);

    const run = createEvaluationRun({
      datasetId: command.datasetId,
      agentVersion: command.agentVersion,
      agentUrl: command.agentUrl,
      metrics: resolved.metricConfig,
      ...(command.sourceCommand ? { sourceCommand: command.sourceCommand } : {}),
    });
    await this.evalRepo.saveRun(run);
    return run;
  }
}
