import { createDataset } from "../../domain/evaluation";
import type {
  Dataset,
  DatasetExample,
  DatasetExampleId,
  DatasetId,
  EvaluationResult,
  EvaluationRunId,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import {
  DatasetNotFoundError,
  EvaluationRunNotFoundError,
} from "../evaluation-errors";
import type { UploadExamplesUseCase } from "./upload-examples.use-case";

export type AddRunCasesTarget =
  | { datasetId: DatasetId }
  | { newDataset: { projectId?: string; name: string; description?: string } };

export type AddRunCasesToDatasetCommand = {
  runId: EvaluationRunId;
  /** Omit to copy every scored case of the run. */
  exampleIds?: DatasetExampleId[];
  target: AddRunCasesTarget;
};

export type AddRunCasesToDatasetResult = {
  dataset: Dataset;
  examples: DatasetExample[];
  skippedExampleIds: DatasetExampleId[];
};

/**
 * Copies scored cases of an evaluation run into a dataset. Each new example
 * keeps the source example's input, expected output and metadata (which for
 * benchmark imports carries the database paths, e.g. `sqlitePath` and
 * `duckdbPath`), and records the run's actual agent output as `output`.
 */
export class AddRunCasesToDatasetUseCase {
  constructor(
    private readonly datasetRepository: DatasetRepository,
    private readonly evaluationRepository: EvaluationRepository,
    private readonly uploadExamples: UploadExamplesUseCase,
  ) {}

  async execute(
    command: AddRunCasesToDatasetCommand,
  ): Promise<AddRunCasesToDatasetResult> {
    const run = await this.evaluationRepository.findRunById(command.runId);
    if (!run) throw new EvaluationRunNotFoundError(command.runId);

    const sourceDataset = await this.datasetRepository.findDatasetById(
      run.datasetId,
    );
    if (!sourceDataset) throw new DatasetNotFoundError(run.datasetId);

    const target = await this.resolveTarget(command.target, sourceDataset);

    const requested = command.exampleIds
      ? new Set<string>(command.exampleIds)
      : null;
    const results = await this.evaluationRepository.listResults(command.runId, {
      includeRawArtifacts: false,
    });
    const resultByExampleId = new Map<string, EvaluationResult>();
    for (const result of results) {
      if (!requested || requested.has(result.exampleId)) {
        resultByExampleId.set(result.exampleId, result);
      }
    }

    const sourceExamples = await this.datasetRepository.listExamples(
      run.datasetId,
      [...resultByExampleId.keys()] as DatasetExampleId[],
    );

    const examples = sourceExamples.flatMap((source) => {
      const result = resultByExampleId.get(source.id);
      if (!result) return [];
      return [
        {
          input: source.input,
          output: result.agentOutput,
          context: source.context ?? undefined,
          goldenOutput: source.goldenOutput,
          metadata: {
            ...source.metadata,
            sourceRunId: run.id,
            sourceDatasetId: run.datasetId,
            sourceDatasetName: sourceDataset.name,
            sourceExampleId: source.id,
            sourceResultId: result.id,
            sourceAgentVersion: run.agentVersion,
          },
        },
      ];
    });

    const foundIds = new Set<string>(
      sourceExamples.map((example) => example.id),
    );
    const skippedExampleIds = (command.exampleIds ?? []).filter(
      (id) => !foundIds.has(id),
    );

    const saved =
      examples.length > 0
        ? await this.uploadExamples.execute({
            datasetId: target.id,
            examples,
          })
        : [];

    return { dataset: target, examples: saved, skippedExampleIds };
  }

  private async resolveTarget(
    target: AddRunCasesTarget,
    sourceDataset: Dataset,
  ): Promise<Dataset> {
    if ("datasetId" in target) {
      const existing = await this.datasetRepository.findDatasetById(
        target.datasetId,
      );
      if (!existing) throw new DatasetNotFoundError(target.datasetId);
      return existing;
    }

    const dataset = createDataset({
      projectId: target.newDataset.projectId ?? sourceDataset.projectId,
      name: target.newDataset.name,
      description: target.newDataset.description,
      sourceType: sourceDataset.sourceType,
      sourceMetadata: sourceDataset.sourceMetadata,
    });
    await this.datasetRepository.saveDataset(dataset);
    return dataset;
  }
}
