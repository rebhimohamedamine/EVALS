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
  if (!databaseUrl) {
    throw new Error("[judge-worker] DATABASE_URL is required");
  }

  const batchSize = Number(process.env["JUDGE_BATCH_SIZE"] ?? "10");
  const sleepMs = Number(process.env["JUDGE_SLEEP_MS"] ?? "5000");
  const loopMode = process.env["JUDGE_LOOP"] ?? "loop";

  const sql = postgres(databaseUrl);
  const selector = new SelectInteractionsForEvalUseCase(sql);
  const judgeClient = createLLMJudgeClient();
  const judgeUseCase = new JudgeInteractionUseCase(sql, judgeClient);

  logger.info(
    {
      batchSize,
      sleepMs,
      loopMode,
    },
    "[judge-worker] Starting judge worker",
  );

  const runOnce = loopMode === "once";

  try {
    while (true) {
      const interactions = await selector.execute({ limit: batchSize });

      if (!interactions.length) {
        logger.info("[judge-worker] No interactions to judge");
        if (runOnce) break;
        await sleep(sleepMs);
        continue;
      }

      logger.info(
        { count: interactions.length },
        "[judge-worker] Judging interactions",
      );

      for (const interaction of interactions) {
        try {
          const result = await judgeUseCase.execute({
            interactionId: interaction.id,
          });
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

      if (runOnce) break;
      await sleep(sleepMs);
    }
  } finally {
    await sql.end();
  }

  logger.info("[judge-worker] Stopped");
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[judge-worker] Unhandled error");
  process.exitCode = 1;
});
