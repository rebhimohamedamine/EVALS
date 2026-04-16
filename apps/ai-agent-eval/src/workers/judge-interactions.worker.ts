import postgres from "postgres";
import { getLogger } from "../lib/logger";
import { SelectInteractionsForEvalUseCase } from "../application/use-cases/select-interactions-for-eval.use-case";
import { JudgeInteractionUseCase } from "../application/use-cases/judge-interaction.use-case";
import { createLLMJudgeClient } from "../infrastructure/adapters/llm-judge-client.adapter";
import type { LLMJudgeClient } from "../application/use-cases/judge-interaction.use-case";
import type { Logger } from "pino";
import type { MetricResult } from "../domain/evaluation";
import { getRubric } from "../rubrics";
import {
  getLocalInteraction,
  saveLocalInteractionEvals,
  selectLocalInteractionsForEval,
} from "../infrastructure/persistence/json-file-interaction.store";
import type { LocalInteractionRow } from "../infrastructure/persistence/json-file-interaction.store";

async function sleep(ms: number) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function main() {
  const logger = await getLogger();

  const databaseUrl = process.env["DATABASE_URL"];
  const batchSize = Number(process.env["JUDGE_BATCH_SIZE"] ?? "10");
  const sleepMs = Number(process.env["JUDGE_SLEEP_MS"] ?? "5000");
  const loopMode = process.env["JUDGE_LOOP"] ?? "loop";
  const judgeClient = createLLMJudgeClient();

  if (!databaseUrl) {
    await runLocalJudgeWorker({
      batchSize,
      sleepMs,
      loopMode,
      judgeClient,
      logger,
    });
    return;
  }

  const sql = postgres(databaseUrl);
  const selector = new SelectInteractionsForEvalUseCase(sql);
  const judgeUseCase = new JudgeInteractionUseCase(sql, judgeClient, logger);

  logger.info(
    {
      batchSize,
      sleepMs,
      loopMode,
    },
    "[judge-worker] Starting judge worker",
  );

  const runOnce = loopMode === "once";
  const channel = "interactions_ingested";

  let isRunning = false;
  let pendingWake = false;
  let hadWorkLastCycle = false;

  const runBatch = async (reason: "notify" | "poll" | "start") => {
    if (isRunning) {
      pendingWake = true;
      return;
    }

    isRunning = true;
    try {
      const interactions = await selector.execute({ limit: batchSize });

      if (!interactions.length) {
        if (hadWorkLastCycle) {
          logger.info(
            { reason },
            "[judge-worker] No interactions to judge (idle)",
          );
        }
        hadWorkLastCycle = false;
        return;
      }

      hadWorkLastCycle = true;
      logger.info(
        { count: interactions.length, reason },
        "[judge-worker] Judging interactions",
      );

      for (const interaction of interactions) {
        try {
          logger.debug(
            {
              interactionId: interaction.id,
              taskType: interaction.taskType,
              env: interaction.env,
            },
            "[judge-worker] JudgeInteractionUseCase.execute.start",
          );

          const result = await judgeUseCase.execute({
            interactionId: interaction.id,
          });

          logger.debug(
            {
              interactionId: interaction.id,
              metricCount: result.metrics.length,
              metrics: result.metrics.map((m) => ({
                metric: m.metric,
                score: m.score,
                passed: m.passed,
              })),
            },
            "[judge-worker] JudgeInteractionUseCase.execute.finish",
          );

          logger.info(
            {
              interactionId: interaction.id,
              metricCount: result.metrics.length,
            },
            "[judge-worker] Judged interaction",
          );
        } catch (err) {
          logger.warn(
            { interactionId: interaction.id, err },
            "[judge-worker] Failed to judge interaction",
          );
        }
      }
    } finally {
      isRunning = false;
      if (pendingWake) {
        pendingWake = false;
        await runBatch("notify");
      }
    }
  };

  try {
    await (sql as unknown as { listen: Function }).listen(channel, () => {
      void runBatch("notify");
    });

    await runBatch("start");
    if (runOnce) return;

    while (true) {
      await sleep(sleepMs);
      await runBatch("poll");
    }
  } finally {
    try {
      await (
        sql as unknown as { listen?: { sql?: { end: Function } } }
      ).listen?.sql?.end?.({ timeout: 0 });
    } catch {
      /* ignore */
    }
    await sql.end();
  }

  logger.info("[judge-worker] Stopped");
}

async function runLocalJudgeWorker(params: {
  batchSize: number;
  sleepMs: number;
  loopMode: string;
  judgeClient: LLMJudgeClient;
  logger: Logger;
}) {
  const { batchSize, sleepMs, loopMode, judgeClient, logger } = params;
  const runOnce = loopMode === "once";

  logger.info(
    { batchSize, sleepMs, loopMode, storage: "local-json" },
    "[judge-worker] Starting local JSON judge worker",
  );

  while (true) {
    const interactions = await selectLocalInteractionsForEval({ limit: batchSize });
    if (!interactions.length) {
      logger.info("[judge-worker] No local interactions to judge (idle)");
      if (runOnce) return;
      await sleep(sleepMs);
      continue;
    }

    logger.info(
      { count: interactions.length },
      "[judge-worker] Judging local interactions",
    );

    for (const interaction of interactions) {
      try {
        const result = await judgeLocalInteraction(interaction, judgeClient);
        logger.info(
          {
            interactionId: result.interactionId,
            metricCount: result.metrics.length,
          },
          "[judge-worker] Judged local interaction",
        );
      } catch (err) {
        logger.warn(
          { interactionId: interaction.id, err },
          "[judge-worker] Failed to judge local interaction",
        );
      }
    }

    if (runOnce) return;
    await sleep(sleepMs);
  }
}

async function judgeLocalInteraction(
  interaction: LocalInteractionRow,
  judgeClient: LLMJudgeClient,
): Promise<{ interactionId: string; metrics: MetricResult[] }> {
  const row = await getLocalInteraction(String(interaction.id));
  if (!row) throw new Error("Interaction not found");

  const rubric = getRubric(row.task_type);
  if (!rubric) return { interactionId: String(row.id), metrics: [] };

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

  return {
    interactionId: String(row.id),
    metrics: response.metrics.map((metric) => ({
      metric: metric.metricName as never,
      category: "overall",
      score: metric.score,
      passed: metric.score >= 0.5,
      detail: metric.reason ?? undefined,
    })),
  };
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[judge-worker] Unhandled error");
  process.exitCode = 1;
});
