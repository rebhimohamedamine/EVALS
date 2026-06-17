export const JOB_NAMES = {
  JUDGE_INTERACTION: "judge.interaction",
  EVAL_RUN_EXECUTE: "eval.run.execute",
  LLM_JUDGE_METRIC_RUN: "llm-judge.metric-run",
  TRACE_INGEST_OTLP: "trace.ingest.otlp",
} as const;

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

export type JudgeInteractionJobPayload = {
  mode: "batch";
  limit?: number;
};

export type EvalRunExecuteJobPayload = {
  runId: string;
};

export type LlmJudgeMetricRunJobPayload = {
  runId: string;
  input: Record<string, unknown>;
};

export type OtlpIngestJobPayload = {
  apiKey: string;
  projectId?: string;
  request: Record<string, unknown>;
};

export type JobPayloadByName = {
  [JOB_NAMES.JUDGE_INTERACTION]: JudgeInteractionJobPayload;
  [JOB_NAMES.EVAL_RUN_EXECUTE]: EvalRunExecuteJobPayload;
  [JOB_NAMES.LLM_JUDGE_METRIC_RUN]: LlmJudgeMetricRunJobPayload;
  [JOB_NAMES.TRACE_INGEST_OTLP]: OtlpIngestJobPayload;
};

export type QueueJobRecord = {
  id: string;
  name: JobName;
  payload: JobPayloadByName[JobName];
  attempts: number;
  maxAttempts: number;
  status: "pending" | "processing" | "completed" | "failed";
  lastError?: string;
  createdAt: string;
  updatedAt: string;
};

export type FailedJobRecord = {
  jobId: string;
  name: JobName;
  payload: JobPayloadByName[JobName];
  attempts: number;
  lastError: string;
  failedAt: string;
};
