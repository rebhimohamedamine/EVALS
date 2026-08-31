import { newEvaluationResultId } from "../../domain/evaluation";
import type {
  EvaluationRunId,
  EvaluationResult,
} from "../../domain/evaluation";
import { computeRunCompleteness } from "../../domain/run-completeness";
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
import { CaseMetricScorer } from "../case-metric-scorer";
import { filterToCurrentVersion } from "../../domain/dataset-version";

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
    private readonly metricScorer = new CaseMetricScorer(),
  ) {}

  async execute(
    runId: EvaluationRunId,
    exampleIds?: string[],
  ): Promise<ExecuteEvaluationRunResult> {
    const logger = await getLogger();
    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new EvaluationRunNotFoundError(runId);

    await this.evalRepo.updateRunStatus(runId, "running", {
      startedAt: new Date(),
    });

    // Fetched unfiltered so the completeness check below (which decides the
    // run's final status) always reflects the *whole* dataset, even when
    // `exampleIds` scopes this particular execution to a handful of cases
    // (e.g. rerunning cases that failed to produce output earlier).
    const dataset = await this.datasetRepo.findDatasetById(run.datasetId);
    const projectId = dataset?.projectId ?? "default";
    const allExamplesRaw = await this.datasetRepo.listExamples(run.datasetId);
    const allExamples = dataset
      ? filterToCurrentVersion(dataset, allExamplesRaw)
      : allExamplesRaw;
    const examples =
      exampleIds && exampleIds.length > 0
        ? allExamples.filter((example) => exampleIds.includes(example.id))
        : allExamples;
    let completed = 0;
    let failed = 0;
    let firstResponseOutput: string | null = null;
    const savedResults: EvaluationResult[] = [];

    if (allExamples.length === 0) {
      await this.evalRepo.updateRunStatus(runId, "failed", {
        completedAt: new Date(),
        errorMessage: "Dataset has no examples to execute.",
      });
      throw new EvaluationPreflightFailedError(
        "Dataset has no examples to execute.",
      );
    }

    // A scoped rerun with stale/typo'd example ids shouldn't clobber the
    // status of an otherwise-healthy run — error out without touching it.
    if (examples.length === 0) {
      throw new EvaluationPreflightFailedError(
        "None of the given exampleIds match this dataset.",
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
        const scored = await this.metricScorer.score({
          example,
          goldenOutput: example.goldenOutput,
          agentOutput: responseOutput,
          metrics: run.metrics,
        });

        const result: EvaluationResult = {
          id: newEvaluationResultId(),
          runId,
          exampleId: example.id,
          agentOutput: responseOutput,
          metrics: scored.metrics,
          metadata: {
            artifacts: scored.artifacts,
          },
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
    // Status reflects the *whole* dataset, not just the (possibly scoped)
    // subset just executed — otherwise rerunning 2 cases inside a 500-case
    // run would incorrectly flip the run back to "completed" prematurely,
    // or "failed" if only that small subset errored.
    const savedResultsAfterRun = await this.evalRepo.listResults(runId);
    const { isComplete } = computeRunCompleteness(
      allExamples.map((example) => example.id),
      savedResultsAfterRun.map((result) => result.exampleId),
    );
    const finalStatus = fullyFailed
      ? "failed"
      : isComplete
        ? "completed"
        : "running";
    await this.evalRepo.updateRunStatus(runId, finalStatus, {
      ...(finalStatus !== "running" ? { completedAt: new Date() } : {}),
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
