import PgBoss from "pg-boss";
import { getLogger } from "../../lib/logger";
import { JOB_NAMES, type JobName, type JobPayloadByName } from "./queue.types";
import { redactSensitivePayload } from "./safe-job-payload";

let bossInstance: PgBoss | undefined;
let bossStarted = false;
const ensuredQueues = new Set<string>();

async function ensureQueue(boss: PgBoss, name: JobName): Promise<void> {
  if (ensuredQueues.has(name)) return;
  try {
    await boss.createQueue(name);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (!/already exists|duplicate/i.test(message)) {
      throw err;
    }
  }
  ensuredQueues.add(name);
}

async function ensureAllQueues(boss: PgBoss): Promise<void> {
  for (const name of Object.values(JOB_NAMES)) {
    await ensureQueue(boss, name);
  }
}

async function getBoss(): Promise<PgBoss> {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) {
    throw new Error("DATABASE_URL is required for pg-boss queue");
  }

  if (!bossInstance) {
    bossInstance = new PgBoss({
      connectionString,
      schema: process.env["PG_BOSS_SCHEMA"] ?? "pgboss",
      retryLimit: 3,
      retryDelay: 5,
      retryBackoff: true,
      // pg-boss max is strictly < 24 hours (24 fails attorney assert)
      expireInHours: 23,
    });
    // pg-boss extends EventEmitter and emits "error" for connection-level
    // issues (e.g. a pooled connection dropped by the server). Without a
    // listener, Node treats an unhandled "error" event as fatal and crashes
    // the process.
    bossInstance.on("error", (err) => {
      void getLogger().then((logger) => logger.error({ err }, "pg-boss error"));
    });
  }

  if (!bossStarted) {
    await bossInstance.start();
    await ensureAllQueues(bossInstance);
    bossStarted = true;
  }

  return bossInstance;
}

export async function enqueuePgBossJob<N extends JobName>(params: {
  name: N;
  payload: JobPayloadByName[N];
}): Promise<string> {
  const boss = await getBoss();
  await ensureQueue(boss, params.name);
  const jobId = await boss.send(params.name, params.payload, {
    retryLimit: 3,
    retryDelay: 5,
    retryBackoff: true,
  });
  if (!jobId) {
    throw new Error(`pg-boss did not enqueue job "${params.name}"`);
  }
  return jobId;
}

export async function schedulePgBossCronJob(params: {
  name: JobName;
  cron: string;
  payload: JobPayloadByName[JobName];
}): Promise<void> {
  const boss = await getBoss();
  await ensureQueue(boss, params.name);
  await boss.schedule(params.name, params.cron, params.payload, {
    tz: "UTC",
  });
}

export async function startPgBossWorker(params: {
  name: JobName;
  handler: (payload: JobPayloadByName[JobName]) => Promise<void>;
  onComplete?: (payload: JobPayloadByName[JobName]) => void;
  onError?: (payload: JobPayloadByName[JobName], error: unknown) => void;
}): Promise<void> {
  const boss = await getBoss();
  await ensureQueue(boss, params.name);
  await boss.work(params.name, async (jobs) => {
    const batch = Array.isArray(jobs) ? jobs : [jobs];
    for (const job of batch) {
      const payload = job.data as JobPayloadByName[JobName];
      try {
        await params.handler(payload);
        params.onComplete?.(payload);
      } catch (error) {
        params.onError?.(payload, error);
        throw error;
      }
    }
  });
}

// Test-only convenience: synchronously pull and complete the next pending
// job for a queue, instead of subscribing via startPgBossWorker's polling
// work() loop. Used by integration tests that need deterministic
// "process exactly the job I just enqueued" behavior.
export async function fetchNextPgBossJob<N extends JobName>(
  name: N,
): Promise<{ id: string; payload: JobPayloadByName[N] } | null> {
  const boss = await getBoss();
  await ensureQueue(boss, name);
  const jobs = await boss.fetch<JobPayloadByName[N]>(name);
  const job = jobs[0];
  if (!job) return null;
  return { id: job.id, payload: job.data as JobPayloadByName[N] };
}

export async function completePgBossJob(name: JobName, id: string): Promise<void> {
  const boss = await getBoss();
  await boss.complete(name, id);
}

export async function failPgBossJob(name: JobName, id: string): Promise<void> {
  const boss = await getBoss();
  await boss.fail(name, id);
}

export async function stopPgBoss(): Promise<void> {
  if (bossInstance && bossStarted) {
    await bossInstance.stop();
    bossStarted = false;
  }
}

export async function recordPgBossDeadLetter(params: {
  jobId: string;
  name: JobName;
  payload: JobPayloadByName[JobName];
  error: string;
}): Promise<void> {
  const connectionString = process.env["DATABASE_URL"];
  if (!connectionString) return;

  const postgres = (await import("postgres")).default;
  const sql = postgres(connectionString, { max: 1 });
  try {
    await sql`
      CREATE TABLE IF NOT EXISTS queue_failed_jobs (
        job_id      TEXT PRIMARY KEY,
        job_name    TEXT NOT NULL,
        payload     JSONB NOT NULL,
        last_error  TEXT NOT NULL,
        failed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`
      INSERT INTO queue_failed_jobs (job_id, job_name, payload, last_error, failed_at)
      VALUES (
        ${params.jobId},
        ${params.name},
        ${sql.json(redactSensitivePayload(params.payload) as never)},
        ${params.error},
        NOW()
      )
      ON CONFLICT (job_id) DO UPDATE SET
        last_error = EXCLUDED.last_error,
        failed_at = EXCLUDED.failed_at
    `;
  } finally {
    await sql.end();
  }
}
