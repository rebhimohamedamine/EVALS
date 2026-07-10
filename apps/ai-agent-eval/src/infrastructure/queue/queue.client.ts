import type { JobName, JobPayloadByName } from "./queue.types";
import { JsonFileQueueStore } from "./json-file-queue.store";
import { enqueuePgBossJob } from "./pg-boss-queue";

const jsonQueue = new JsonFileQueueStore();

export function isPostgresQueueEnabled(): boolean {
  if (
    process.env["EVAL_FORCE_JSON_STORE"] === "1" ||
    (process.env["QWERY_EVAL_STORAGE"] ?? "").trim().toLowerCase() === "json"
  ) {
    return false;
  }
  return Boolean(process.env["DATABASE_URL"]?.trim());
}

export async function enqueueJob<N extends JobName>(params: {
  name: N;
  payload: JobPayloadByName[N];
}): Promise<string> {
  if (isPostgresQueueEnabled()) {
    return enqueuePgBossJob(params);
  }
  return jsonQueue.enqueue(params);
}

export function getJsonFileQueueStore(): JsonFileQueueStore {
  return jsonQueue;
}
