import postgres from "postgres";
import { getLogger } from "../lib/logger";
import { SelectInteractionsForEvalUseCase } from "../application/use-cases/select-interactions-for-eval.use-case";
import { JudgeInteractionUseCase } from "../application/use-cases/judge-interaction.use-case";
import { createLLMJudgeClient } from "../infrastructure/adapters/llm-judge-client.adapter";

async function sleep(ms: number) {
  await new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

async function main() {
  const logger = await getLogger();

  const databaseUrl = process.env["DATABASE_URL"];
  if (!databaseUrl) throw new Error("DATABASE_URL is required.");
  const batchSize = Number(process.env["JUDGE_BATCH_SIZE"] ?? "10");
  const sleepMs = Number(process.env["JUDGE_SLEEP_MS"] ?? "5000");
  const loopMode = process.env["JUDGE_LOOP"] ?? "loop";
  const judgeClient = createLLMJudgeClient();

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
    await (
      sql as unknown as { listen: (channel: string, cb: () => void) => Promise<void> }
    ).listen(channel, () => {
      void runBatch("notify");
    });

    await runBatch("start");
    if (runOnce) {
      logger.info("[judge-worker] Stopped");
      return;
    }

    while (true) {
      await sleep(sleepMs);
      await runBatch("poll");
    }
  } finally {
    try {
      await (
        sql as unknown as {
          listen?: { sql?: { end: (opts?: { timeout?: number }) => Promise<void> } };
        }
      ).listen?.sql?.end?.({ timeout: 0 });
    } catch {
      /* ignore */
    }
    await sql.end();
  }
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[judge-worker] Unhandled error");
  process.exitCode = 1;
});
