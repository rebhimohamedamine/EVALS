import {
  computeAllMetrics,
  newEvaluationResultId,
} from "../../domain/evaluation";
import type {
  EvaluationRunId,
  EvaluationResult,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import type { AgentExecutorPort } from "../../domain/ports/agent-executor.port";
import {
  EvaluationPreflightFailedError,
  EvaluationRunNotFoundError,
} from "../evaluation-errors";
import { getLogger } from "../../lib/logger";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import { getClickHouseClient } from "../../infrastructure/clickhouse/client";
import { writeEvalResultsToClickHouse } from "../../infrastructure/clickhouse/clickhouse-eval-results.writer";

function contextToString(context: string | Record<string, unknown> | null): string | null {
  if (context === null) return null;
  if (typeof context === "string") return context;
  try {
    return JSON.stringify(context);
  } catch {
    return String(context);
  }
}

export type ExecuteEvaluationRunResult = {
  runId: EvaluationRunId;
  total: number;
  completed: number;
  failed: number;
};

export class ExecuteEvaluationRunUseCase {
  constructor(
    private readonly datasetRepo: DatasetRepository,
    private readonly evalRepo: EvaluationRepository,
    private readonly agentExecutor: AgentExecutorPort,
  ) {}

  async execute(runId: EvaluationRunId): Promise<ExecuteEvaluationRunResult> {
    const logger = await getLogger();
    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new EvaluationRunNotFoundError(runId);

    await this.evalRepo.updateRunStatus(runId, "running", {
      startedAt: new Date(),
    });

    const examples = await this.datasetRepo.listExamples(run.datasetId);
    const dataset = await this.datasetRepo.findDatasetById(run.datasetId);
    const projectId = dataset?.projectId ?? "default";
    let completed = 0;
    let failed = 0;
    let firstResponseOutput: string | null = null;
    const savedResults: EvaluationResult[] = [];

    if (examples.length === 0) {
      await this.evalRepo.updateRunStatus(runId, "failed", {
        completedAt: new Date(),
        errorMessage: "Dataset has no examples to execute.",
      });
      throw new EvaluationPreflightFailedError(
        "Dataset has no examples to execute.",
      );
    }

    const firstExample = examples[0]!;
    try {
      const preflight = await this.agentExecutor.executeAgent(
        firstExample.input,
        contextToString(firstExample.context),
        run.agentUrl,
      );
      firstResponseOutput = preflight.output;
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Unknown preflight error";
      await this.evalRepo.updateRunStatus(runId, "failed", {
        completedAt: new Date(),
        errorMessage: `Preflight failed: ${msg}`,
      });
      throw new EvaluationPreflightFailedError(
        `Agent preflight failed before run execution. ${msg}`,
      );
    }

    for (const [index, example] of examples.entries()) {
      try {
        const responseOutput =
          index === 0 && firstResponseOutput !== null
            ? firstResponseOutput
            : (
                await this.agentExecutor.executeAgent(
                  example.input,
                  contextToString(example.context),
                  run.agentUrl,
                )
              ).output;
        const metrics = computeAllMetrics({
          goldenOutput: example.goldenOutput,
          agentOutput: responseOutput,
          config: run.metrics,
        });

        const result: EvaluationResult = {
          id: newEvaluationResultId(),
          runId,
          exampleId: example.id,
          agentOutput: responseOutput,
          metrics,
          createdAt: new Date(),
        };
        await this.evalRepo.saveResult(result);
        savedResults.push(result);
        completed++;
      } catch (err) {
        failed++;
        logger.warn(
          { exampleId: example.id, err },
          "[eval] Example failed — skipping",
        );
      }
    }

    const fullyFailed = completed === 0 && failed > 0;
    const finalStatus = fullyFailed ? "failed" : "completed";
    await this.evalRepo.updateRunStatus(runId, finalStatus, {
      completedAt: new Date(),
      ...(fullyFailed
        ? { errorMessage: "All examples failed during execution." }
        : {}),
    });
    publishDashboardEvent({
      type: "eval.run.completed",
      projectId,
      runId,
      status: finalStatus,
    });

    const clickhouse = getClickHouseClient();
    if (clickhouse && savedResults.length > 0) {
      await writeEvalResultsToClickHouse({
        client: clickhouse,
        projectId,
        results: savedResults,
      });
    }

    return { runId, total: examples.length, completed, failed };
  }
}
