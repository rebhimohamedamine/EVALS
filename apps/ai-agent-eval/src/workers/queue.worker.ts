import { randomUUID } from "node:crypto";
import { getLogger } from "../lib/logger";
import { JOB_HANDLERS } from "../infrastructure/queue/job-handlers";
import {
  getJsonFileQueueStore,
  isPostgresQueueEnabled,
} from "../infrastructure/queue/queue.client";
import { JOB_NAMES, type JobName } from "../infrastructure/queue/queue.types";
import { safeJobPayloadSummary } from "../infrastructure/queue/safe-job-payload";
import {
  recordPgBossDeadLetter,
  startPgBossWorker,
  stopPgBoss,
} from "../infrastructure/queue/pg-boss-queue";

async function sleep(ms: number) {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function runJsonFileWorker() {
  const logger = await getLogger();
  const queue = getJsonFileQueueStore();
  const pollMs = Number(process.env["QUEUE_POLL_MS"] ?? "1000");
  const runOnce = process.env["QUEUE_LOOP"] === "once";

  logger.info({ pollMs, storage: "json-file" }, "[queue-worker] Starting");

  do {
    const job = await queue.claimNext();
    if (!job) {
      if (runOnce) return;
      await sleep(pollMs);
      continue;
    }

    const handler = JOB_HANDLERS[job.name as JobName];
    if (!handler) {
      await queue.fail(job, `Unknown job name: ${job.name}`);
      continue;
    }

    try {
      await handler(job.payload as never);
      await queue.complete(job.id);
      logger.info({ jobId: job.id, name: job.name }, "[queue-worker] Completed job");
    } catch (err) {
      const message = err instanceof Error ? err.message : "Job failed";
      await queue.fail(job, message);
      logger.warn({ jobId: job.id, name: job.name, err }, "[queue-worker] Job failed");
    }
  } while (!runOnce);
}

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

  await new Promise<void>(() => {
    /* keep process alive */
  });
}

async function main() {
  if (isPostgresQueueEnabled()) {
    await runPgBossWorkers();
    return;
  }
  await runJsonFileWorker();
}

main().catch(async (err) => {
  const logger = await getLogger();
  logger.error({ err }, "[queue-worker] Unhandled error");
  await stopPgBoss().catch(() => undefined);
  process.exitCode = 1;
});
