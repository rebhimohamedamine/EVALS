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
} from "./queue.types";
import {
  getLocalInteraction,
  saveLocalInteractionEvals,
  selectLocalInteractionsForEval,
} from "../persistence/json-file-interaction.store";
import type { LocalInteractionRow } from "../persistence/json-file-interaction.store";
import { getRubric } from "../../rubrics";
import type { MetricResult } from "../../domain/evaluation";
import type { LLMJudgeClient } from "../../application/use-cases/judge-interaction.use-case";
import type { Logger } from "pino";
import type { EvaluationRunId } from "../../domain/evaluation";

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
  const batchSize = payload.limit ?? Number(process.env["JUDGE_BATCH_SIZE"] ?? "10");

  if (!databaseUrl) {
    await judgeLocalBatch({ batchSize, logger });
    return;
  }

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
  const { llmJudgeIntegrationStore, observabilityMetricStore, adaptiveMetricStore } =
    getContainer();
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

async function judgeLocalBatch(params: {
  batchSize: number;
  logger: Logger;
}): Promise<void> {
  const judgeClient = createLLMJudgeClient();
  const interactions = await selectLocalInteractionsForEval({
    limit: params.batchSize,
  });
  for (const interaction of interactions) {
    try {
      await judgeLocalInteraction(interaction, judgeClient);
    } catch (err) {
      params.logger.warn(
        { interactionId: interaction.id, err },
        "[queue-worker] Failed to judge local interaction",
      );
      throw err;
    }
  }
}

async function judgeLocalInteraction(
  interaction: LocalInteractionRow,
  judgeClient: LLMJudgeClient,
): Promise<void> {
  const row = await getLocalInteraction(String(interaction.id));
  if (!row) throw new Error("Interaction not found");

  const rubric = getRubric(row.task_type);
  if (!rubric) return;

  const prompt = rubric.buildPrompt({
    id: row.id,
    timestamp: new Date(row.created_at),
    tenantId: row.tenant_id,
    app: row.app,
    env: row.env,
    agentName: row.agent_name,
    agentVersion: row.agent_version,
    modelName: row.model_name,
    modelVersion: row.model_version,
    sessionId: row.session_id,
    turnIndex: row.turn_index,
    taskType: row.task_type,
    payload: row.payload,
  });

  const response = await judgeClient.judge({
    rubric,
    interaction: {
      id: row.id,
      task_type: row.task_type,
      env: row.env,
      app: row.app,
      agent_name: row.agent_name,
      agent_version: row.agent_version,
      model_name: row.model_name,
      model_version: row.model_version,
      payload: row.payload,
      created_at: new Date(row.created_at),
    },
    prompt,
  });

  await saveLocalInteractionEvals(
    response.metrics.map((metric) => ({
      interaction_id: row.id,
      metric_name: metric.metricName,
      rubric_id: rubric.id,
      rubric_version: rubric.version,
      judge_model: response.model,
      score: metric.score,
      label: metric.label ?? null,
      reason: metric.reason ?? null,
      details: {
        ...(metric.details ?? {}),
        ...(response.overallConfidence === null
          ? {}
          : { overall_confidence: response.overallConfidence }),
      },
    })),
  );

  const metrics: MetricResult[] = response.metrics.map((metric) => ({
    metric: metric.metricName as never,
    category: "overall",
    score: metric.score,
    passed: metric.score >= 0.5,
    detail: metric.reason ?? undefined,
  }));
  void metrics;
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

export const JOB_HANDLERS = {
  [JOB_NAMES.JUDGE_INTERACTION]: handleJudgeInteractionJob,
  [JOB_NAMES.EVAL_RUN_EXECUTE]: handleEvalRunExecuteJob,
  [JOB_NAMES.EVAL_RUN_RERUN_CASES]: handleEvalRunRerunCasesJob,
  [JOB_NAMES.LLM_JUDGE_METRIC_RUN]: handleLlmJudgeMetricRunJob,
  [JOB_NAMES.TRACE_INGEST_OTLP]: handleOtlpIngestJob,
  [JOB_NAMES.MONITOR_EVAL]: handleMonitorEvalJob,
  [JOB_NAMES.METRIC_RETUNE]: handleMetricRetuneJob,
  [JOB_NAMES.METRIC_RECALCULATE]: handleMetricRecalculateJob,
} as const;
