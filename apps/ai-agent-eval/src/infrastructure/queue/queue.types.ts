import type {
  GepaConfig,
  Miprov2Config,
  PromptOptimizationMetricsConfig,
  PromptOptimizationRunConfig,
  PromptOptimizationTarget,
} from "../../domain/prompt-optimization";

export const JOB_NAMES = {
  JUDGE_INTERACTION: "judge.interaction",
  EVAL_RUN_EXECUTE: "eval.run.execute",
  EVAL_RUN_RERUN_CASES: "eval.run.rerun-cases",
  LLM_JUDGE_METRIC_RUN: "llm-judge.metric-run",
  TRACE_INGEST_OTLP: "trace.ingest.otlp",
  MONITOR_EVAL: "monitor.eval",
  METRIC_RETUNE: "metric.retune",
  METRIC_RECALCULATE: "metric.recalculate",
  PROMPT_OPTIMIZATION_RUN: "prompt.optimization.run",
  DIAGNOSTIC_SCAN: "diagnostic.scan",
  DIAGNOSTIC_SCAN_DAILY: "diagnostic.scan.daily",
} as const;

export type JobName = (typeof JOB_NAMES)[keyof typeof JOB_NAMES];

export type JudgeInteractionJobPayload = {
  mode: "batch";
  limit?: number;
};

export type EvalRunExecuteJobPayload = {
  runId: string;
  /** When set, only these dataset example ids are (re)executed — the run's
   *  overall status still reflects whether *all* dataset examples are scored,
   *  not just this subset (see hasScoredAllExamples in
   *  execute-evaluation-inline.use-case.ts, mirrored for this path). */
  exampleIds?: string[];
};

export type EvalRunRerunCasesJobPayload = {
  runId: string;
  exampleIds: string[];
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

export type MonitorEvalJobPayload = {
  monitorId: string;
  traceId: string;
  apiKey: string;
};

export type MetricRetuneJobPayload = {
  projectId: string;
  metricName: string;
  createdBy?: string;
};

export type MetricRecalculateJobPayload = {
  projectId: string;
  metricName: string;
  apiKey: string;
  createdBy?: string;
  versionId?: string;
};

export type PromptOptimizationRunJobPayload = {
  projectId: string;
  datasetId: string;
  promptTemplate?: string;
  messages?: Array<{ role: "system" | "user" | "assistant"; content: string }>;
  algorithm: "GEPA" | "MIPROv2";
  label?: string;
  iterations?: number;
  maxExamples?: number;
  metric?: "equals" | "json_schema" | "geval" | "levenshtein";
  metricParams?: {
    caseSensitive?: boolean;
    jsonSchema?: string;
    taskIntroduction?: string;
    evaluationCriteria?: string;
    referenceKey?: string;
  };
  metrics?: PromptOptimizationMetricsConfig;
  metricPacks?: string[];
  target?: PromptOptimizationTarget;
  gepa?: Partial<GepaConfig>;
  miprov2?: Partial<Miprov2Config>;
  runConfig?: Partial<PromptOptimizationRunConfig>;
  engine?: "legacy" | "sdk";
  integrationId?: string;
  saveToPromptStudio?: boolean;
  promptId?: string;
};

export type DiagnosticScanJobPayload = {
  projectId: string;
};

export type DiagnosticScanDailyJobPayload = {
  triggeredAt?: string;
};

export type JobPayloadByName = {
  [JOB_NAMES.JUDGE_INTERACTION]: JudgeInteractionJobPayload;
  [JOB_NAMES.EVAL_RUN_EXECUTE]: EvalRunExecuteJobPayload;
  [JOB_NAMES.EVAL_RUN_RERUN_CASES]: EvalRunRerunCasesJobPayload;
  [JOB_NAMES.LLM_JUDGE_METRIC_RUN]: LlmJudgeMetricRunJobPayload;
  [JOB_NAMES.TRACE_INGEST_OTLP]: OtlpIngestJobPayload;
  [JOB_NAMES.MONITOR_EVAL]: MonitorEvalJobPayload;
  [JOB_NAMES.METRIC_RETUNE]: MetricRetuneJobPayload;
  [JOB_NAMES.METRIC_RECALCULATE]: MetricRecalculateJobPayload;
  [JOB_NAMES.PROMPT_OPTIMIZATION_RUN]: PromptOptimizationRunJobPayload;
  [JOB_NAMES.DIAGNOSTIC_SCAN]: DiagnosticScanJobPayload;
  [JOB_NAMES.DIAGNOSTIC_SCAN_DAILY]: DiagnosticScanDailyJobPayload;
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
