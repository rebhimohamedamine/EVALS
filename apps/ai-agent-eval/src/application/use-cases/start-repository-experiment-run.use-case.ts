import { v4 as uuidv4 } from "uuid";
import type {
  RegisteredExperimentRepository,
  RepositoryExperimentRun,
} from "../../domain/repository-experiments";
import { getRepositoryExperiment } from "../../infrastructure/repositories/experiment-discovery";
import { resolveGitRef } from "../../infrastructure/git/git-ref.service";
import { saveRepositoryExperimentRun } from "../../infrastructure/persistence/repository-experiment-run.store";

export type StartRepositoryExperimentRunCommand = {
  repository: RegisteredExperimentRepository;
  experimentId: string;
  before?: string;
  after?: string;
  model?: string;
  keepWorktrees?: boolean;
};

export class StartRepositoryExperimentRunUseCase {
  async execute(
    command: StartRepositoryExperimentRunCommand,
  ): Promise<RepositoryExperimentRun> {
    const detail = await getRepositoryExperiment(
      command.repository,
      command.experimentId,
    );
    if (!detail) {
      throw new Error(`Experiment not found: ${command.experimentId}`);
    }

    const createdAt = new Date().toISOString();
    const runId = uuidv4();
    const variants = await Promise.all(
      detail.experiment.variants.map(async (variant) => {
        const gitRef =
          variant.id === "before" || variant.id === "baseline"
            ? (command.before ?? variant.ref)
            : variant.id === "after" || variant.id === "candidate"
              ? (command.after ?? variant.ref)
              : variant.ref;
        const gitSha = await resolveGitRef({
          repositoryPath: command.repository.path,
          ref: gitRef,
        });
        const shortSha = gitSha.slice(0, 8);
        return {
          variantId: variant.id,
          label: variant.label,
          gitRef,
          gitSha,
          agentVersion: `${detail.experiment.id}:${variant.id}:${shortSha}`,
          worktreePath: null,
          evalRunId: null,
          serverUrl: null,
          command: null,
          exitCode: null,
          resultPath: null,
          result: null,
          startedAt: null,
          completedAt: null,
          status: "queued" as const,
          errorMessage: null,
          logs: [],
        };
      }),
    );

    const run: RepositoryExperimentRun = {
      id: runId,
      repositoryId: command.repository.id,
      experimentId: detail.experiment.id,
      datasetId: detail.experiment.datasetId ?? detail.experiment.datasetName,
      datasetName: detail.experiment.datasetName,
      dataset: detail.experiment.dataset,
      ...(detail.experiment.suiteId ? { suiteId: detail.experiment.suiteId } : {}),
      status: "queued",
      primaryMetric: detail.experiment.primaryMetric,
      metrics: detail.experiment.metrics,
      guardrails: detail.experiment.guardrails,
      ...(detail.experiment.guardrailConfig
        ? { guardrailConfig: detail.experiment.guardrailConfig }
        : {}),
      ...(detail.experiment.prepare ? { prepare: detail.experiment.prepare } : {}),
      ...(detail.experiment.server ? { server: detail.experiment.server } : {}),
      ...(detail.experiment.eval ? { eval: detail.experiment.eval } : {}),
      ...(detail.experiment.metricConfig ? { metricConfig: detail.experiment.metricConfig } : {}),
      ...(detail.experiment.runtime ? { runtime: detail.experiment.runtime } : {}),
      ...(detail.experiment.adapter ? { adapter: detail.experiment.adapter } : {}),
      execution: detail.experiment.execution,
      manifest: null,
      datasetSnapshotPath: null,
      variants,
      model:
        command.model ??
        detail.experiment.model ??
        process.env["EVAL_MODEL"] ??
        null,
      keepWorktrees: command.keepWorktrees ?? false,
      comparison: null,
      caseComparisons: [],
      guardrailResults: [],
      createdAt,
      startedAt: null,
      completedAt: null,
      errorMessage: null,
    };

    await saveRepositoryExperimentRun(run);
    return run;
  }
}
