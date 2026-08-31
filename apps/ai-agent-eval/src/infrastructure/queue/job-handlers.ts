import postgres from "postgres";
import { getContainer } from "../container";
import { getLogger } from "../../lib/logger";
import {
  executeLlmJudgeMetricRun,
  evaluationInputSchema,
} from "../../application/use-cases/execute-llm-judge-metric-run.use-case";
import { JudgeInteractionUseCase } from "../../application/use-cases/judge-interaction.use-case";
import { SelectInteractionsForEvalUseCase } from "../../application/use-cases/select-interactions-for-eval.use-case";
import { createLLMJudgeClient } from "../adapters/llm-judge-client.adapter";
import { ingestOtlpBatch } from "../otel/ingest-otlp-batch";
import { parseExportTraceServiceRequest } from "../otel/otlp.parser";
import { resolveApiKeyId } from "./api-key-reference";
import {
  JOB_NAMES,
  type EvalRunExecuteJobPayload,
  type EvalRunRerunCasesJobPayload,
  type JudgeInteractionJobPayload,
  type LlmJudgeMetricRunJobPayload,
  type MetricRecalculateJobPayload,
  type MetricRetuneJobPayload,
  type MonitorEvalJobPayload,
  type OtlpIngestJobPayload,
  type PromptOptimizationRunJobPayload,
} from "./queue.types";
import type { EvaluationRunId } from "../../domain/evaluation";
import { executePromptOptimizationStudioRun } from "../../application/prompt-optimization-service";

type LegacyApiKeyPayload = {
  apiKey?: string;
  apiKeyId?: string;
};

function resolveJobApiKey(payload: LegacyApiKeyPayload): string {
  if (payload.apiKeyId) return resolveApiKeyId(payload.apiKeyId);
  if (payload.apiKey) return payload.apiKey;
  throw new Error("Job payload is missing apiKeyId");
}

export async function handleJudgeInteractionJob(
  payload: JudgeInteractionJobPayload,
): Promise<void> {
  const logger = await getLogger();
  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const batchSize =
    payload.limit ?? Number(process.env["JUDGE_BATCH_SIZE"] ?? "10");

  const sql = postgres(databaseUrl);
  const selector = new SelectInteractionsForEvalUseCase(sql);
  const judgeUseCase = new JudgeInteractionUseCase(
    sql,
    createLLMJudgeClient(),
    logger,
  );

  try {
    const interactions = await selector.execute({ limit: batchSize });
    for (const interaction of interactions) {
      try {
        await judgeUseCase.execute({ interactionId: interaction.id });
      } catch (err) {
        logger.warn(
          { interactionId: interaction.id, err },
          "[queue-worker] Failed to judge interaction",
        );
        throw err;
      }
    }
  } finally {
    await sql.end();
  }
}

export async function handleEvalRunExecuteJob(
  payload: EvalRunExecuteJobPayload,
): Promise<void> {
  const { useCases } = getContainer();
  await useCases.executeEvaluationRun.execute(
    payload.runId as EvaluationRunId,
    payload.exampleIds,
  );
}

export async function handleEvalRunRerunCasesJob(
  payload: EvalRunRerunCasesJobPayload,
): Promise<void> {
  const { useCases } = getContainer();
  await useCases.rerunEvaluationCases.execute({
    runId: payload.runId as EvaluationRunId,
    exampleIds: payload.exampleIds,
  });
}

export async function handleLlmJudgeMetricRunJob(
  payload: LlmJudgeMetricRunJobPayload,
): Promise<void> {
  const logger = await getLogger();
  const {
    llmJudgeIntegrationStore,
    observabilityMetricStore,
    adaptiveMetricStore,
  } = getContainer();
  const run = await llmJudgeIntegrationStore.getRun(payload.runId);
  if (!run) {
    throw new Error(`LLM judge metric run not found: ${payload.runId}`);
  }
  const input = evaluationInputSchema.parse(payload.input);
  await executeLlmJudgeMetricRun({
    store: llmJudgeIntegrationStore,
    observabilityMetricStore,
    adaptiveMetricStore,
    run,
    input,
  });
  const updatedRun = await llmJudgeIntegrationStore.getRun(payload.runId);
  if (
    updatedRun &&
    (updatedRun.failedItems > 0 || updatedRun.status === "failed")
  ) {
    logger.warn(
      {
        runId: updatedRun.id,
        status: updatedRun.status,
        completedItems: updatedRun.completedItems,
        failedItems: updatedRun.failedItems,
        failedItemErrors: updatedRun.items
          .filter((item) => item.status === "failed")
          .map((item) => ({ id: item.id, error: item.error })),
      },
      "[queue-worker] LLM judge metric run completed with failed items",
    );
  }
}

export async function handleOtlpIngestJob(
  payload: OtlpIngestJobPayload,
): Promise<void> {
  const request = parseExportTraceServiceRequest(payload.request);
  const apiKey = resolveJobApiKey(payload);
  await ingestOtlpBatch({
    apiKey,
    projectId: payload.projectId,
    request,
  });
}

export async function handleMonitorEvalJob(
  payload: MonitorEvalJobPayload,
): Promise<void> {
  const { monitorStore, evaluateTraceMonitor } = getContainer();
  const monitor = await monitorStore.findById(payload.monitorId);
  if (!monitor) {
    throw new Error(`Monitor not found: ${payload.monitorId}`);
  }
  await evaluateTraceMonitor.execute(
    {
      monitorId: monitor.id,
      traceId: payload.traceId as never,
      apiKey: resolveJobApiKey(payload),
    },
    monitor,
  );
}

export async function handleMetricRetuneJob(
  payload: MetricRetuneJobPayload,
): Promise<void> {
  const { retuneAdaptiveMetric } = getContainer();
  await retuneAdaptiveMetric.execute({
    projectId: payload.projectId,
    metricName: payload.metricName,
    createdBy: payload.createdBy ?? "system",
  });
}

export async function handleMetricRecalculateJob(
  payload: MetricRecalculateJobPayload,
): Promise<void> {
  const { recalculateAdaptiveMetric } = getContainer();
  await recalculateAdaptiveMetric.execute({
    projectId: payload.projectId,
    metricName: payload.metricName,
    apiKey: resolveJobApiKey(payload),
    createdBy: payload.createdBy ?? "system",
    versionId: payload.versionId,
  });
}

export async function handlePromptOptimizationRunJob(
  payload: PromptOptimizationRunJobPayload,
): Promise<void> {
  const logger = await getLogger();
  const {
    promptOptimizationStore,
    useCases,
    llmJudgeIntegrationStore,
    agentExecutor,
    caseMetricScorer,
  } = getContainer();

  const result = await executePromptOptimizationStudioRun(
    {
      store: promptOptimizationStore,
      getDataset: useCases.getDataset,
      llmJudgeIntegrationStore,
      pushPrompt: useCases.pushPrompt,
      agentExecutor,
      caseMetricScorer,
    },
    {
      projectId: payload.projectId,
      datasetId: payload.datasetId,
      promptTemplate: payload.promptTemplate,
      messages: payload.messages,
      algorithm: payload.algorithm,
      label: payload.label,
      iterations: payload.iterations,
      maxExamples: payload.maxExamples,
      metric: payload.metric,
      metricParams: payload.metricParams,
      metrics: payload.metrics,
      metricPacks: payload.metricPacks,
      target: payload.target,
      gepa: payload.gepa,
      miprov2: payload.miprov2,
      runConfig: payload.runConfig,
      engine: payload.engine,
      integrationId: payload.integrationId,
      saveToPromptStudio: payload.saveToPromptStudio,
      promptId: payload.promptId,
    },
  );

  logger.info(
    {
      reportId: result.report.id,
      algorithm: result.report.algorithm,
      bestId: result.report.bestId,
      promptStudio: result.promptStudio,
    },
    "[queue-worker] Prompt optimization completed",
  );
}

export const JOB_HANDLERS = {
  [JOB_NAMES.JUDGE_INTERACTION]: handleJudgeInteractionJob,
  [JOB_NAMES.EVAL_RUN_EXECUTE]: handleEvalRunExecuteJob,
  [JOB_NAMES.EVAL_RUN_RERUN_CASES]: handleEvalRunRerunCasesJob,
  [JOB_NAMES.LLM_JUDGE_METRIC_RUN]: handleLlmJudgeMetricRunJob,
  [JOB_NAMES.TRACE_INGEST_OTLP]: handleOtlpIngestJob,
  [JOB_NAMES.MONITOR_EVAL]: handleMonitorEvalJob,
  [JOB_NAMES.METRIC_RETUNE]: handleMetricRetuneJob,
  [JOB_NAMES.METRIC_RECALCULATE]: handleMetricRecalculateJob,
  [JOB_NAMES.PROMPT_OPTIMIZATION_RUN]: handlePromptOptimizationRunJob,
} as const;
