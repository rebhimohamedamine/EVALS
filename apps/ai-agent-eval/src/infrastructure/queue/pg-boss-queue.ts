import { randomUUID } from "node:crypto";
import PgBoss from "pg-boss";
import type { JobName, JobPayloadByName } from "./queue.types";

let bossInstance: PgBoss | undefined;
let bossStarted = false;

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
  }

  if (!bossStarted) {
    await bossInstance.start();
    bossStarted = true;
  }

  return bossInstance;
}

export async function enqueuePgBossJob<N extends JobName>(params: {
  name: N;
  payload: JobPayloadByName[N];
}): Promise<string> {
  const boss = await getBoss();
  const jobId = await boss.send(params.name, params.payload, {
    retryLimit: 3,
    retryDelay: 5,
    retryBackoff: true,
  });
  return jobId ?? randomUUID();
}

export async function startPgBossWorker(params: {
  name: JobName;
  handler: (payload: JobPayloadByName[JobName]) => Promise<void>;
}): Promise<void> {
  const boss = await getBoss();
  await boss.work(params.name, async (jobs) => {
    const batch = Array.isArray(jobs) ? jobs : [jobs];
    for (const job of batch) {
      await params.handler(job.data as JobPayloadByName[JobName]);
    }
  });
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
        ${sql.json(params.payload as never)},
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
