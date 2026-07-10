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

export type StartEvaluationRunCommand = {
  datasetId: DatasetId;
  agentVersion: string;
  agentUrl: string;
  metrics: Partial<EvaluationMetricsConfig>;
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
    const examples = await this.datasetRepo.listExamples(command.datasetId);
    const qualityReport = assessDatasetQuality(examples, command.metrics);
    if (!qualityReport.ok) throw new DatasetQualityGateError(qualityReport);

    const run = createEvaluationRun({
      datasetId: command.datasetId,
      agentVersion: command.agentVersion,
      agentUrl: command.agentUrl,
      metrics: command.metrics,
      ...(command.sourceCommand ? { sourceCommand: command.sourceCommand } : {}),
    });
    await this.evalRepo.saveRun(run);
    return run;
  }
}
