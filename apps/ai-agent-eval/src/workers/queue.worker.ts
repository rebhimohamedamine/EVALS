import { randomUUID } from "node:crypto";
import { getLogger } from "../lib/logger";
import { JOB_HANDLERS } from "../infrastructure/queue/job-handlers";
import { JOB_NAMES } from "../infrastructure/queue/queue.types";
import { safeJobPayloadSummary } from "../infrastructure/queue/safe-job-payload";
import {
  recordPgBossDeadLetter,
  startPgBossWorker,
  stopPgBoss,
} from "../infrastructure/queue/pg-boss-queue";

async function runPgBossWorkers() {
  const logger = await getLogger();
  logger.info({ storage: "pg-boss" }, "[queue-worker] Starting");

  const names = Object.values(JOB_NAMES);
  await Promise.all(
    names.map((name) =>
      startPgBossWorker({
        name,
        handler: async (payload) => {
          try {
            await JOB_HANDLERS[name](payload as never);
          } catch (err) {
            const message = err instanceof Error ? err.message : "Job failed";
            await recordPgBossDeadLetter({
              jobId: randomUUID(),
              name,
              payload: payload as never,
              error: message,
            });
            throw err;
          }
        },
        onComplete: (payload) => {
          logger.info(
            { name, payload: safeJobPayloadSummary(payload) },
            "[queue-worker] Completed job",
          );
        },
        onError: (payload, err) => {
          logger.warn(
            { name, payload: safeJobPayloadSummary(payload), err },
            "[queue-worker] Job failed",
          );
        },
      }),
    ),
  );

  try {
    const { schedulePgBossCronJob } = await import(
      "../infrastructure/queue/pg-boss-queue"
    );
    await schedulePgBossCronJob({
      name: JOB_NAMES.DIAGNOSTIC_SCAN_DAILY,
      cron: "5 0 * * *",
      payload: {},
    });
    logger.info(
      { cron: "5 0 * * *", tz: "UTC" },
      "[queue-worker] Scheduled daily diagnostic scans",
    );
  } catch (err) {
    logger.warn({ err }, "[queue-worker] Failed to schedule daily diagnostics");
  }

  await new Promise<void>(() => {
    /* keep process alive */
  });
}

async function main() {
  await runPgBossWorkers();
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[queue-worker] Unhandled error");
  await stopPgBoss().catch(() => undefined);
  process.exitCode = 1;
});
