import {
  averageQualityScore,
  newEvaluationResultId,
  PASS_THRESHOLD,
} from "../../domain/evaluation";
import type {
  DatasetExampleId,
  EvaluationResult,
  EvaluationRunId,
  MetricCategory,
  MetricName,
  MetricResult,
  EvalTraceEvidence,
  EvalSessionEvidence,
} from "../../domain/evaluation";
import type { DatasetRepository } from "../../domain/ports/dataset-repository.port";
import type { EvaluationRepository } from "../../domain/ports/evaluation-repository.port";
import { EvaluationRunNotFoundError } from "../evaluation-errors";
import { publishDashboardEvent } from "../../infrastructure/events/dashboard-event-bus";
import type { PostgresPromptRepository } from "../../infrastructure/persistence/postgres-prompt.repository";
import type { EvaluationArtifacts } from "../../domain/eval-architecture";
import { CaseMetricScorer } from "../case-metric-scorer";
import { filterToCurrentVersion } from "../../domain/dataset-version";

type PromptRepo = PostgresPromptRepository;

function artifactSourceForOutput(output: InlineOutput): string {
  const connectorResponse = output.metadata?.["connectorResponse"];
  if (connectorResponse === undefined) {
    return output.generatedOutput;
  }

  try {
    return JSON.stringify({
      finalAnswer: output.generatedOutput,
      connectorSelectedOutput: output.metadata?.["connectorSelectedOutput"],
      connectorResponse,
    });
  } catch {
    return output.generatedOutput;
  }
}

// ─── Types ────────────────────────────────────────────────────────────────────

export type InlineOutput = {
  exampleId: string;
  generatedOutput: string;
  metadata?: Record<string, unknown>;
  durationMs?: number;
  tokenUsage?: {
    inputTokens: number;
    outputTokens: number;
    totalTokens: number;
    costInCredits?: number;
  };
  costUsd?: number;
  sqlExecutionTimeMs?: number;
  actualTools?: Array<
    | string
    | {
        name: string;
        arguments?: unknown;
        required?: boolean;
      }
  >;
  customMetrics?: {
    name: string;
    score: number;
    passed: boolean;
    detail?: string;
  }[];
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
};

export type ExecuteEvaluationInlineCommand = {
  runId: EvaluationRunId;
  outputs: InlineOutput[];
  /** Optional prompt attributions to record after the run completes. */
  prompts?: Array<{ promptId: string; promptVersionId: string }>;
};

export type InlineCaseResult = {
  exampleId: string;
  generatedOutput: string;
  groundTruth: string;
  artifacts?: EvaluationArtifacts;
  actualTools?: InlineOutput["actualTools"];
  metrics: MetricResult[];
  score: number;
  passed: boolean;
  error?: string;
};

export type ExecuteEvaluationInlineResult = {
  runId: EvaluationRunId;
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: InlineCaseResult[];
};

// ─── Use Case ─────────────────────────────────────────────────────────────────

export class ExecuteEvaluationInlineUseCase {
  constructor(
    private readonly datasetRepo: DatasetRepository,
    private readonly evalRepo: EvaluationRepository,
    private readonly promptRepo?: PromptRepo,
    private readonly metricScorer = new CaseMetricScorer(),
  ) {}

  async execute(
    command: ExecuteEvaluationInlineCommand,
  ): Promise<ExecuteEvaluationInlineResult> {
    const { runId, outputs } = command;

    const run = await this.evalRepo.findRunById(runId);
    if (!run) throw new EvaluationRunNotFoundError(runId);

    const dataset = await this.datasetRepo.findDatasetById(run.datasetId);
    const projectId = dataset?.projectId ?? "default";

    const notifyRunUpdate = (status: string) => {
      publishDashboardEvent({
        type: "eval.run.completed",
        projectId,
        runId,
        status,
      });
    };

    // Fetch current-version examples upfront for golden output lookup
    const allExamples = await this.datasetRepo.listExamples(run.datasetId);
    const examples = dataset ? filterToCurrentVersion(dataset, allExamples) : allExamples;
    const exampleMap = new Map(examples.map((e) => [e.id as string, e]));
    const goldenMap = new Map<string, string>(
      examples.map((e) => [e.id, e.goldenOutput]),
    );

    await this.evalRepo.updateRunStatus(runId, "running", {
      startedAt: new Date(),
    });
    notifyRunUpdate("running");

    let passedCount = 0;
    let totalScore = 0;
    const resultRows: InlineCaseResult[] = [];
    for (const output of outputs) {
      const golden = goldenMap.get(output.exampleId) ?? "";
      const generatedOutput = output.generatedOutput;
      const artifactSource = artifactSourceForOutput(output);
      const example = exampleMap.get(output.exampleId);
      let artifacts: EvaluationArtifacts = { rawResponse: artifactSource };

      let builtInMetrics: MetricResult[] = [];
      if (example) {
        try {
          const scored = await this.metricScorer.score({
            example,
            goldenOutput: golden,
            agentOutput: generatedOutput,
            metrics: run.metrics,
            artifactSource,
            trace: output.trace,
            session: output.session,
          });
          artifacts = scored.artifacts;
          builtInMetrics = scored.metrics;
        } catch {
          builtInMetrics = [];
        }
      }

      // Merge client-side custom metric scores tagged with category: 'custom'
      const customMetrics: MetricResult[] = (output.customMetrics ?? []).map(
        (cm) => ({
          metric: cm.name as MetricName,
          category: "custom" as MetricCategory,
          score: Math.max(0, Math.min(1, cm.score)),
          passed: cm.passed,
          ...(cm.detail ? { detail: cm.detail } : {}),
        }),
      );

      const allMetrics: MetricResult[] = [...builtInMetrics, ...customMetrics];

      const score = averageQualityScore(allMetrics);
      const passed = score >= PASS_THRESHOLD;

      totalScore += score;
      if (passed) passedCount++;

      // Persist the result
      const evalResult: EvaluationResult = {
        id: newEvaluationResultId(),
        runId,
        exampleId: output.exampleId as DatasetExampleId,
        agentOutput: generatedOutput,
        metrics: allMetrics,
        metadata: {
          artifacts,
          ...(output.metadata ?? {}),
          ...(typeof output.durationMs === "number"
            ? { durationMs: output.durationMs }
            : {}),
          ...(output.tokenUsage ? { tokenUsage: output.tokenUsage } : {}),
          ...(typeof output.costUsd === "number" ? { costUsd: output.costUsd } : {}),
          ...(typeof output.sqlExecutionTimeMs === "number"
            ? { sqlExecutionTimeMs: output.sqlExecutionTimeMs }
            : {}),
        },
        createdAt: new Date(),
      };
      await this.evalRepo.saveResult(evalResult);

      resultRows.push({
        exampleId: output.exampleId,
        generatedOutput,
        groundTruth: golden,
        artifacts,
        ...(output.actualTools ? { actualTools: output.actualTools } : {}),
        metrics: allMetrics,
        score,
        passed,
      });
    }

    const savedResults = await this.evalRepo.listResults(runId);
    const completedExampleIds = new Set(
      savedResults.map((result) => result.exampleId as string),
    );
    const hasScoredAllExamples = examples.every((example) =>
      completedExampleIds.has(example.id),
    );

    await this.evalRepo.updateRunStatus(
      runId,
      hasScoredAllExamples ? "completed" : "running",
      hasScoredAllExamples ? { completedAt: new Date() } : {},
    );
    notifyRunUpdate(hasScoredAllExamples ? "completed" : "running");

    // Write prompt attribution rows if provided
    if (command.prompts && command.prompts.length > 0 && this.promptRepo) {
      try {
        await this.promptRepo.saveRunPrompts(
          command.prompts.map((p) => ({ evalRunId: runId, ...p })),
        );
      } catch {
        // Non-fatal — attribution failure should not fail the eval run
      }
    }

    const avgScore =
      outputs.length > 0
        ? Math.round((totalScore / outputs.length) * 1000) / 1000
        : 0;

    return {
      runId,
      total: outputs.length,
      passed: passedCount,
      failed: outputs.length - passedCount,
      avgScore,
      results: resultRows,
    };
  }
}
