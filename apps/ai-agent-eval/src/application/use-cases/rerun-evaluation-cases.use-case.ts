import { resolve } from "node:path";
import type { EvaluationRunId } from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import {
  EvaluationPreflightFailedError,
  EvaluationRunNotFoundError,
} from "../evaluation-errors";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import { getLogger } from "../../lib/logger";
import {
  expandCommand,
  spawnCommand,
  type CommandExecution,
} from "./shared/command-runner";

const DEFAULT_RERUN_TIMEOUT_MS = 45 * 60 * 1000;

export type RerunEvaluationCasesResult = {
  runId: EvaluationRunId;
  exampleIds: string[];
  exitCode: number | null;
};

// Replays the script that originally produced a run's outputs (see
// EvaluationRun.sourceCommand), scoped to specific example ids — the
// counterpart to ExecuteEvaluationRunUseCase's exampleIds filter for runs the
// backend never called the agent for itself (client-executed benchmarks like
// BirdBenchmark). The replayed script reads EVAL_RUN_ID/EVAL_CASE_IDS to
// target the existing run and case subset — see evalSuite() in
// packages/tracing-sdk/src/eval/eval-runner.ts.
export class RerunEvaluationCasesUseCase {
  constructor(
    private readonly evalRepo: EvaluationRepository,
    private readonly datasetRepo: DatasetRepository,
  ) {}

  async execute(input: {
    runId: EvaluationRunId;
    exampleIds: string[];
  }): Promise<RerunEvaluationCasesResult> {
    const logger = await getLogger();
    const run = await this.evalRepo.findRunById(input.runId);
    if (!run) throw new EvaluationRunNotFoundError(input.runId);
    if (!run.sourceCommand) {
      throw new EvaluationPreflightFailedError(
        "This run has no replayable command — it was executed via agentUrl, " +
          "not a client script. Use POST /runs/:runId/execute with exampleIds instead.",
      );
    }

    const dataset = await this.datasetRepo.findDatasetById(run.datasetId);
    const projectId = dataset?.projectId ?? "default";

    const env: NodeJS.ProcessEnv = {
      ...process.env,
      EVAL_RUN_ID: input.runId,
      EVAL_CASE_IDS: input.exampleIds.join(","),
    };
    const execution: CommandExecution = {
      cwd: resolve(process.cwd(), run.sourceCommand.workingDirectory ?? "."),
      command: expandCommand(run.sourceCommand.command, env),
      timeoutMs: run.sourceCommand.timeoutMs ?? DEFAULT_RERUN_TIMEOUT_MS,
    };

    let result: Awaited<ReturnType<typeof spawnCommand>>;
    try {
      result = await spawnCommand(execution, env);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logger.warn(
        { runId: input.runId, exampleIds: input.exampleIds, err },
        "[eval] Rerun command failed to start",
      );
      // A failed rerun *attempt* shouldn't regress the run's own status
      // (e.g. a previously "completed" run stays "completed").
      throw new Error(`Rerun command failed to start: ${message}`);
    }

    if (result.exitCode !== 0) {
      logger.warn(
        {
          runId: input.runId,
          exampleIds: input.exampleIds,
          exitCode: result.exitCode,
          logs: result.logs,
        },
        "[eval] Rerun command exited non-zero",
      );
      throw new Error(`Rerun command exited with code ${result.exitCode}`);
    }

    const updatedRun = await this.evalRepo.findRunById(input.runId);
    publishDashboardEvent({
      type: "eval.run.completed",
      projectId,
      runId: input.runId,
      status: updatedRun?.status ?? run.status,
    });

    return {
      runId: input.runId,
      exampleIds: input.exampleIds,
      exitCode: result.exitCode,
    };
  }
}
