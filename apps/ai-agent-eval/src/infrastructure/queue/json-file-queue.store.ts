import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { getDataDir } from "../persistence/json-file-store";
import type {
  FailedJobRecord,
  JobName,
  JobPayloadByName,
  QueueJobRecord,
} from "./queue.types";
import {
  normalizeLegacyPayloadForRetry,
  redactSensitivePayload,
} from "./safe-job-payload";

const QUEUE_DIR = "queue";
const PENDING_FILE = "pending.json";
const FAILED_FILE = "failed.json";

async function readJson<T>(path: string, fallback: T): Promise<T> {
  if (!existsSync(path)) return fallback;
  const raw = await readFile(path, "utf8");
  return JSON.parse(raw) as T;
}

async function writeJsonAtomic(path: string, value: unknown): Promise<void> {
  const dir = join(path, "..");
  await mkdir(dir, { recursive: true });
  const tempPath = `${path}.${randomUUID()}.tmp`;
  await writeFile(tempPath, JSON.stringify(value, null, 2), "utf8");
  await rename(tempPath, path);
}

function queueDir(): string {
  return join(getDataDir(), QUEUE_DIR);
}

function pendingPath(): string {
  return join(queueDir(), PENDING_FILE);
}

function failedPath(): string {
  return join(queueDir(), FAILED_FILE);
}

export class JsonFileQueueStore {
  async enqueue<N extends JobName>(params: {
    name: N;
    payload: JobPayloadByName[N];
    maxAttempts?: number;
  }): Promise<string> {
    const now = new Date().toISOString();
    const job: QueueJobRecord = {
      id: randomUUID(),
      name: params.name,
      payload: params.payload,
      attempts: 0,
      maxAttempts: params.maxAttempts ?? 3,
      status: "pending",
      createdAt: now,
      updatedAt: now,
    };
    const pending = await readJson<QueueJobRecord[]>(pendingPath(), []);
    pending.push(job);
    await writeJsonAtomic(pendingPath(), pending);
    return job.id;
  }

  async claimNext(): Promise<QueueJobRecord | null> {
    const pending = await readJson<QueueJobRecord[]>(pendingPath(), []);
    const index = pending.findIndex((job) => job.status === "pending");
    if (index < 0) return null;

    const job = pending[index]!;
    job.status = "processing";
    job.attempts += 1;
    job.updatedAt = new Date().toISOString();
    pending[index] = job;
    await writeJsonAtomic(pendingPath(), pending);
    return job;
  }

  async complete(jobId: string): Promise<void> {
    const pending = await readJson<QueueJobRecord[]>(pendingPath(), []);
    const next = pending.filter((job) => job.id !== jobId);
    await writeJsonAtomic(pendingPath(), next);
  }

  async fail(job: QueueJobRecord, error: string): Promise<void> {
    const pending = await readJson<QueueJobRecord[]>(pendingPath(), []);
    const index = pending.findIndex((entry) => entry.id === job.id);
    if (index < 0) return;

    const current = pending[index]!;
    current.payload = normalizeLegacyPayloadForRetry(current.payload);
    current.lastError = error;
    current.updatedAt = new Date().toISOString();

    if (current.attempts >= current.maxAttempts) {
      pending.splice(index, 1);
      await writeJsonAtomic(pendingPath(), pending);
      await this.recordDeadLetter(current, error);
      return;
    }

    current.status = "pending";
    pending[index] = current;
    await writeJsonAtomic(pendingPath(), pending);
  }

  private async recordDeadLetter(
    job: QueueJobRecord,
    error: string,
  ): Promise<void> {
    const failed = await readJson<FailedJobRecord[]>(failedPath(), []);
    failed.push({
      jobId: job.id,
      name: job.name,
      payload: redactSensitivePayload(job.payload) as FailedJobRecord["payload"],
      attempts: job.attempts,
      lastError: error,
      failedAt: new Date().toISOString(),
    });
    await writeJsonAtomic(failedPath(), failed);
  }

  async listFailed(): Promise<FailedJobRecord[]> {
    return readJson<FailedJobRecord[]>(failedPath(), []);
  }
}
