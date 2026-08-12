import type { JobName, JobPayloadByName } from "./queue.types";
import { enqueuePgBossJob } from "./pg-boss-queue";

export async function enqueueJob<N extends JobName>(params: {
  name: N;
  payload: JobPayloadByName[N];
}): Promise<string> {
  return enqueuePgBossJob(params);
}
