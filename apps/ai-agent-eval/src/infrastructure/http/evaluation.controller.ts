import { Hono, type Context } from "hono";
import { zValidator } from "@hono/zod-validator";
import { z } from "zod";
import { createHash } from "node:crypto";
import type postgres from "postgres";
import type { CreateDatasetUseCase } from "../../application/use-cases/create-dataset.use-case";
import type { UpdateDatasetSourceMetadataUseCase } from "../../application/use-cases/update-dataset-source-metadata.use-case";
import type { UploadExamplesUseCase } from "../../application/use-cases/upload-examples.use-case";
import type { ListDatasetsUseCase } from "../../application/use-cases/list-datasets.use-case";
import type { GetDatasetUseCase } from "../../application/use-cases/get-dataset.use-case";
import type { StartEvaluationRunUseCase } from "../../application/use-cases/start-evaluation-run.use-case";
import type { AssessDatasetQualityUseCase } from "../../application/use-cases/assess-dataset-quality.use-case";
import type { ExecuteEvaluationRunUseCase } from "../../application/use-cases/execute-evaluation-run.use-case";
import type { RerunEvaluationCasesUseCase } from "../../application/use-cases/rerun-evaluation-cases.use-case";
import type { GetEvaluationRunUseCase } from "../../application/use-cases/get-evaluation-run.use-case";
import type { ListEvaluationRunsUseCase } from "../../application/use-cases/list-evaluation-runs.use-case";
import type { ListEvaluationRunSummariesUseCase } from "../../application/use-cases/list-evaluation-run-summaries.use-case";
import type { ListEvaluationResultsUseCase } from "../../application/use-cases/list-evaluation-results.use-case";
import type {
  DatasetId,
  EvaluationRunId,
  MetricResult,
} from "../../domain/evaluation";
import type {
  ConversationDatasetId,
  ConversationEvalRunId,
} from "../../domain/conversation-eval";
import {
  DatasetNotFoundError,
  EvaluationRunNotFoundError,
  EvaluationRunNotStoppableError,
  DatasetQualityGateError,
  EvaluationPreflightFailedError,
  ConversationDatasetNotFoundError,
  ConversationEvalRunNotFoundError,
} from "../../application/evaluation-errors";
import {
  computeSessionMetrics,
  computeSpanMetrics,
  computeTraceMetrics,
  PASS_THRESHOLD,
  newEvaluationResultId,
} from "../../domain/evaluation";
import { computeRunCompleteness } from "../../domain/run-completeness";
import type { CreateDatasetFromTracesUseCase } from "../../application/use-cases/create-dataset-from-traces.use-case";
import type { EvaluateTracesDirectlyUseCase } from "../../application/use-cases/evaluate-traces-directly.use-case";
import type { ExecuteEvaluationInlineUseCase } from "../../application/use-cases/execute-evaluation-inline.use-case";
import type { CompareVersionsUseCase } from "../../application/use-cases/compare-versions.use-case";
import type { CreateConversationDatasetUseCase } from "../../application/use-cases/create-conversation-dataset.use-case";
import type { UploadConversationExamplesUseCase } from "../../application/use-cases/upload-conversation-examples.use-case";
import type { ListConversationDatasetsUseCase } from "../../application/use-cases/list-conversation-datasets.use-case";
import type { GetConversationDatasetUseCase } from "../../application/use-cases/get-conversation-dataset.use-case";
import type { StartConversationEvalRunUseCase } from "../../application/use-cases/start-conversation-eval-run.use-case";
import type { ExecuteConversationEvalInlineUseCase } from "../../application/use-cases/execute-conversation-eval-inline.use-case";
import type { GetConversationEvalRunUseCase } from "../../application/use-cases/get-conversation-eval-run.use-case";
import type { ListConversationEvalRunsUseCase } from "../../application/use-cases/list-conversation-eval-runs.use-case";
import type { ListConversationEvalRunSummariesUseCase } from "../../application/use-cases/list-conversation-eval-run-summaries.use-case";
import type { ListConversationEvalResultsUseCase } from "../../application/use-cases/list-conversation-eval-results.use-case";
import type { CompareConversationVersionsUseCase } from "../../application/use-cases/compare-conversation-versions.use-case";

import { TraceEvalStore } from "../persistence/trace-eval.store";
import {
  ObservabilityMetricStore,
  type ObservabilityLevel,
} from "../persistence/observability-metric.store";
import {
  readCollection,
  writeCollection,
} from "../persistence/json-file-store";
import {
  DatabaseConnectivityError,
  isTransientDbError,
} from "../persistence/db-retry";
import { getRubric } from "../../rubrics";
import type { InteractionEnv, InteractionId } from "../../domain/interaction";
import {
  deleteLocalInteractionEvalGroups,
  getLocalInteraction,
  getLocalInteractionEvals,
  listLocalInteractionEvals,
  listLocalInteractions,
} from "../persistence/json-file-interaction.store";
import type {
  LocalInteractionEvalRow,
  LocalInteractionRow,
} from "../persistence/json-file-interaction.store";
import { enqueueJob } from "../queue/queue.client";
import { JOB_NAMES } from "../queue/queue.types";
import type { AuthVariables } from "./auth.middleware";
import { requireOptionalProjectAccess, requireProjectAccess } from "./project-auth";

// ─── Schemas ──────────────────────────────────────────────────────────────────

const createDatasetSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  sourceType: z.enum(["manual", "synthetic", "benchmark"]).optional(),
  sourceMetadata: z.record(z.string(), z.unknown()).optional(),
  currentVersionId: z.string().min(1).nullable().optional(),
});

const updateDatasetSourceMetadataSchema = z.object({
  sourceMetadata: z.record(z.string(), z.unknown()),
});

const expectedToolSchema = z.union([
  z.string(),
  z.object({
    name: z.string().min(1),
    arguments: z.unknown().optional(),
    required: z.boolean().optional(),
  }),
]);

const exampleSchema = z
  .object({
    input: z.string().min(1),
    versionId: z.string().min(1).nullable().optional(),
    output: z.unknown().optional(),
    context: z
      .union([z.string(), z.record(z.string(), z.unknown())])
      .optional(),
    groundTruth: z.string().min(1).optional(),
    goldenOutput: z.string().min(1).optional(),
    generatedOutput: z.string().optional(),
    helpers: z.record(z.string(), z.unknown()).optional(),
    expectedTools: z.array(expectedToolSchema).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .refine(
    (value) => typeof (value.groundTruth ?? value.goldenOutput) === "string",
    { message: "Each example requires groundTruth or goldenOutput" },
  );

const uploadExamplesSchema = z.object({
  examples: z.array(exampleSchema).min(1),
});

const sqlMetricSchema = z.enum([
  "sql_exact_match",
  "sql_normalized_match",
  "sql_syntax_valid",
  "sql_execution_valid",
  "execution_accuracy",
  "table_retrieval_f1",
  "column_mapping_f1",
  "join_key_f1",
  "predicate_f1",
  "query_decomposition_score",
]);
const chartMetricSchema = z.enum([
  "chart_svg_valid",
  "chart_type_match",
  "chart_svg_similarity",
  "chart_data_present",
]);
const toolMetricSchema = z.enum([
  "tool_called",
  "tool_args_exact",
  "tool_args_similarity",
  "tool_sequence_correct",
]);
const overallMetricSchema = z.enum([
  "exact_match",
  "string_similarity",
  "pass_fail",
  "json_exact_match",
  "contains_match",
]);
const spanMetricSchema = z.enum([
  "faithfulness",
  "relevance",
  "instruction_adherence",
  "tool_selection_accuracy",
  "argument_correctness",
  "reasoning_quality",
  "context_precision",
  "context_recall",
  "execution_success_rate",
  "exception_rate",
  "runtime_ms",
  "latency_ms",
  "retry_count",
]);
const traceMetricSchema = z.enum([
  "exact_match",
  "soft_f1",
  "recovery_success",
  "cost_per_trace",
  "time_to_final_answer_ms",
  "failure_mode",
  "tool_efficiency",
  "agentic_planning_quality",
  "goal_completion",
  "trajectory_quality",
  "answer_correctness",
  "final_answer_faithfulness",
  "bird_execution_accuracy",
  "bird_valid_efficiency_score",
  "bird_soft_f1",
  "bird_success_rate",
]);
const sessionMetricSchema = z.enum([
  "task_completion_rate",
  "session_satisfaction_proxy",
  "cost_per_success",
  "session_success",
  "consistency",
  "context_retention",
  "user_correction_recovery",
]);
const traceOverallMetricSchema = z.enum([
  "correctness",
  "reasoning",
  "efficiency",
  "safety",
  "tool_usage",
]);

const observabilitySpanEvidenceSchema = z.object({
  spanId: z.string().optional(),
  parentSpanId: z.string().optional(),
  name: z.string(),
  component: z.enum(["llm", "code", "system"]),
  input: z.string().optional(),
  output: z.string().optional(),
  expectedOutput: z.string().optional(),
  toolName: z.string().optional(),
  toolArguments: z.unknown().optional(),
  expectedToolName: z.string().optional(),
  expectedToolArguments: z.unknown().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  latencyMs: z.number().optional(),
  runtimeMs: z.number().optional(),
  retryCount: z.number().optional(),
  error: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const observabilityTraceEvidenceSchema = z.object({
  traceId: z.string().optional(),
  spans: z.array(observabilitySpanEvidenceSchema).optional(),
  totalLatencyMs: z.number().optional(),
  costUsd: z.number().optional(),
  finalOutput: z.string().optional(),
  expectedOutput: z.string().optional(),
  failureMode: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const observabilitySessionEvidenceSchema = z.object({
  sessionId: z.string().optional(),
  traces: z.array(observabilityTraceEvidenceSchema).optional(),
  turnCount: z.number().optional(),
  totalCostUsd: z.number().optional(),
  userCorrections: z.number().optional(),
  completed: z.boolean().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const computeObservabilityMetricsSchema = z.discriminatedUnion("level", [
  z.object({
    projectId: z.string().min(1).default("default"),
    level: z.literal("span"),
    metrics: z.array(spanMetricSchema).min(1),
    items: z.array(z.object({
      id: z.string().min(1),
      spans: z.array(observabilitySpanEvidenceSchema),
    })).min(1),
  }),
  z.object({
    projectId: z.string().min(1).default("default"),
    level: z.literal("trace"),
    metrics: z.array(traceMetricSchema).min(1),
    items: z.array(z.object({
      id: z.string().min(1),
      goldenOutput: z.string().optional().default(""),
      agentOutput: z.string().optional().default(""),
      trace: observabilityTraceEvidenceSchema.optional(),
    })).min(1),
  }),
  z.object({
    projectId: z.string().min(1).default("default"),
    level: z.literal("session"),
    metrics: z.array(sessionMetricSchema).min(1),
    items: z.array(z.object({
      id: z.string().min(1),
      session: observabilitySessionEvidenceSchema,
    })).min(1),
  }),
]);

const fromTracesExampleSchema = z.object({
  traceId: z.string().min(1),
  goldenOutput: z.string().min(1),
  metadata: z.record(z.string(), z.string()).optional(),
});

const evaluateTracesDirectlySchema = z.object({
  items: z
    .array(
      z.object({
        traceId: z.string().min(1),
        goldenOutput: z.string().optional(),
      }),
    )
    .min(1),
  metrics: z
    .object({
      overall: z
        .array(traceOverallMetricSchema)
        .optional()
        .default([
          "correctness",
          "reasoning",
          "efficiency",
          "safety",
          "tool_usage",
        ]),
    })
    .optional()
    .default({
      overall: [
        "correctness",
        "reasoning",
        "efficiency",
        "safety",
        "tool_usage",
      ],
    }),
});

const createDatasetFromTracesSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  examples: z.array(fromTracesExampleSchema).min(1),
});

const startRunSchema = z.object({
  datasetId: z.string().min(1),
  agentVersion: z.string().min(1),
  agentUrl: z.string().min(1),
  profileId: z.string().min(1).optional(),
  metricPacks: z.array(z.string().min(1)).optional(),
  metrics: z
    .object({
      sql: z.array(sqlMetricSchema).optional().default([]),
      chart: z.array(chartMetricSchema).optional().default([]),
      tool: z.array(toolMetricSchema).optional().default([]),
      overall: z
        .array(overallMetricSchema)
        .optional()
        .default(["exact_match", "string_similarity"]),
      span: z.array(spanMetricSchema).optional().default([]),
      trace: z.array(traceMetricSchema).optional().default([]),
      session: z.array(sessionMetricSchema).optional().default([]),
    })
    .optional()
    .default({
      sql: [],
      chart: [],
      tool: [],
      overall: ["exact_match", "string_similarity"],
      span: [],
      trace: [],
      session: [],
    }),
  // The shell invocation that will (re)generate this run's outputs, for
  // client-executed benchmarks (e.g. BirdBenchmark) — lets a later
  // "rerun cases" request replay it scoped to specific example ids.
  sourceCommand: z
    .object({
      command: z.string().min(1),
      workingDirectory: z.string().min(1).optional(),
      timeoutMs: z.number().positive().optional(),
    })
    .optional(),
});

const assessDatasetQualitySchema = z.object({
  metrics: z
    .object({
      sql: z.array(sqlMetricSchema).optional().default([]),
      chart: z.array(chartMetricSchema).optional().default([]),
      tool: z.array(toolMetricSchema).optional().default([]),
      overall: z
        .array(overallMetricSchema)
        .optional()
        .default(["string_similarity"]),
      span: z.array(spanMetricSchema).optional().default([]),
      trace: z.array(traceMetricSchema).optional().default([]),
      session: z.array(sessionMetricSchema).optional().default([]),
    })
    .optional()
    .default({
      sql: [],
      chart: [],
      tool: [],
      overall: ["string_similarity"],
      span: [],
      trace: [],
      session: [],
    }),
});

const conversationMetricSchema = z.enum([
  "context_retention",
  "task_completion_rate",
  "session_satisfaction_proxy",
  "cost_per_success",
  "session_success",
  "consistency",
  "user_correction_recovery",
]);

const conversationTurnSchema = z
  .object({
    userMessage: z.string().min(1).optional(),
    input: z.string().min(1).optional(),
    goldenResponse: z.string().nullable().optional(),
    groundTruth: z.string().nullable().optional(),
    output: z.unknown().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  })
  .transform((value) => ({
    input: value.input ?? value.userMessage ?? "",
    groundTruth: value.groundTruth ?? value.goldenResponse ?? "",
    output: value.output ?? null,
    metadata: value.metadata,
  }))
  .refine((value) => value.input.trim().length > 0, {
    message: "Each conversation turn requires input",
  })
  .refine((value) => value.groundTruth.trim().length > 0, {
    message: "Each conversation turn requires groundTruth",
  });

const createConversationDatasetSchema = z.object({
  projectId: z.string().min(1).optional(),
  name: z.string().min(1),
  description: z.string().optional(),
  sourceType: z.enum(["manual", "synthetic", "benchmark"]).optional(),
  sourceMetadata: z.record(z.string(), z.unknown()).optional(),
});

const uploadConversationExamplesSchema = z.object({
  examples: z
    .array(
      z.object({
        versionId: z.string().min(1).nullable().optional(),
        turns: z.array(conversationTurnSchema).min(1),
        metadata: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .min(1),
});

const startConversationRunSchema = z.object({
  datasetId: z.string().min(1),
  agentVersion: z.string().min(1),
  perTurnMetrics: z
    .object({
      sql: z.array(sqlMetricSchema).optional().default([]),
      chart: z.array(chartMetricSchema).optional().default([]),
      tool: z.array(toolMetricSchema).optional().default([]),
      overall: z.array(overallMetricSchema).optional().default([]),
      span: z.array(spanMetricSchema).optional().default([]),
      trace: z.array(traceMetricSchema).optional().default([]),
      session: z.array(sessionMetricSchema).optional().default([]),
    })
    .optional()
    .default({
      sql: [],
      chart: [],
      tool: [],
      overall: [],
      span: [],
      trace: [],
      session: [],
    }),
  conversationMetrics: z.array(conversationMetricSchema).optional().default([]),
  sessionMetrics: z.array(sessionMetricSchema).optional().default([]),
});

const evalSpanEvidenceSchema = z.object({
  spanId: z.string().optional(),
  parentSpanId: z.string().optional(),
  name: z.string().min(1),
  component: z.enum(["llm", "code", "system"]),
  input: z.string().optional(),
  output: z.string().optional(),
  expectedOutput: z.string().optional(),
  toolName: z.string().optional(),
  toolArguments: z.unknown().optional(),
  expectedToolName: z.string().optional(),
  expectedToolArguments: z.unknown().optional(),
  startedAt: z.string().optional(),
  endedAt: z.string().optional(),
  latencyMs: z.number().nonnegative().optional(),
  runtimeMs: z.number().nonnegative().optional(),
  retryCount: z.number().nonnegative().optional(),
  error: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const evalTraceEvidenceSchema = z.object({
  traceId: z.string().optional(),
  spans: z.array(evalSpanEvidenceSchema).optional(),
  totalLatencyMs: z.number().nonnegative().optional(),
  costUsd: z.number().nonnegative().optional(),
  finalOutput: z.string().optional(),
  expectedOutput: z.string().optional(),
  failureMode: z.string().optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
});

const evalSessionEvidenceSchema: z.ZodType<{
  sessionId?: string;
  traces?: z.infer<typeof evalTraceEvidenceSchema>[];
  turnCount?: number;
  totalCostUsd?: number;
  userCorrections?: number;
  completed?: boolean;
  metadata?: Record<string, unknown>;
}> = z.lazy(() =>
  z.object({
    sessionId: z.string().optional(),
    traces: z.array(evalTraceEvidenceSchema).optional(),
    turnCount: z.number().nonnegative().optional(),
    totalCostUsd: z.number().nonnegative().optional(),
    userCorrections: z.number().nonnegative().optional(),
    completed: z.boolean().optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
  }),
);

const executeConversationInlineSchema = z.object({
  outputs: z
    .array(
      z.object({
        exampleId: z.string().min(1),
        turns: z
          .array(
            z
              .object({
                agentResponse: z.string().optional(),
                generatedOutput: z.string().optional(),
                durationMs: z.number().nonnegative().optional(),
                messages: z
                  .array(
                    z.object({
                      role: z.enum(["system", "user", "assistant", "tool"]),
                      content: z.string(),
                      name: z.string().optional(),
                      toolCallId: z.string().optional(),
                      turnIndex: z.number().int().nonnegative().optional(),
                    }),
                  )
                  .optional(),
                toolCalls: z
                  .array(
                    z.object({
                      name: z.string().min(1),
                      arguments: z.unknown().optional(),
                      result: z.unknown().optional(),
                      error: z.string().optional(),
                    }),
                  )
                  .optional(),
                stateBefore: z.record(z.string(), z.unknown()).optional(),
                stateAfter: z.record(z.string(), z.unknown()).optional(),
                goalProgress: z.number().min(0).max(1).optional(),
                customMetrics: z
                  .array(
                    z.object({
                      name: z.string().min(1),
                      score: z.number().min(0).max(1),
                      passed: z.boolean(),
                      detail: z.string().optional(),
                    }),
                  )
                  .optional()
                  .default([]),
                trace: evalTraceEvidenceSchema.optional(),
              })
              .refine(
                (value) =>
                  typeof (value.agentResponse ?? value.generatedOutput) ===
                  "string",
                {
                  message:
                    "Each conversation turn output requires agentResponse or generatedOutput",
                },
              ),
          )
          .min(1),
        session: evalSessionEvidenceSchema.optional(),
        stopReason: z
          .enum([
            "agent_error",
            "goal_reached",
            "loop_detected",
            "max_turns",
            "policy_stop",
          ])
          .optional(),
      }),
    )
    .min(1),
});

const benchmarkMetaSchema = z
  .object({
    benchmarkId: z.string().min(1),
    benchmarkVersion: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    variant: z.string().min(1).optional(),
    config: z.record(z.string(), z.unknown()).optional(),
    filters: z.record(z.string(), z.unknown()).optional(),
    assetSnapshot: z.record(z.string(), z.unknown()).optional(),
    summary: z.record(z.string(), z.unknown()).optional(),
    exampleCount: z.number().int().nonnegative().optional(),
  })
  .catchall(z.unknown());

const patchBenchmarkMetaSchema = z.object({
  benchmark_meta: benchmarkMetaSchema,
});

type BenchmarkMetaPayload = z.infer<typeof benchmarkMetaSchema>;

const startBenchmarkRunSchema = startRunSchema.extend({
  benchmarkMeta: benchmarkMetaSchema,
});

const rerunCasesSchema = z.object({
  exampleIds: z.array(z.string().min(1)).min(1),
});

const localBenchmarkMetaByRunId = new Map<string, BenchmarkMetaPayload>();
const LOCAL_BENCHMARK_META_FILE = "benchmark-meta.json";

type LocalBenchmarkMetaRow = {
  runId: string;
  benchmarkMeta: BenchmarkMetaPayload;
};

async function loadLocalBenchmarkMeta(runId: string) {
  const cached = localBenchmarkMetaByRunId.get(runId);
  if (cached) return cached;
  const rows = await readCollection<LocalBenchmarkMetaRow>(
    LOCAL_BENCHMARK_META_FILE,
  );
  for (const row of rows) {
    localBenchmarkMetaByRunId.set(row.runId, row.benchmarkMeta);
  }
  return localBenchmarkMetaByRunId.get(runId) ?? null;
}

async function listLocalBenchmarkMeta() {
  const rows = await readCollection<LocalBenchmarkMetaRow>(
    LOCAL_BENCHMARK_META_FILE,
  );
  for (const row of rows) {
    localBenchmarkMetaByRunId.set(row.runId, row.benchmarkMeta);
  }
  return new Map(localBenchmarkMetaByRunId);
}

async function saveLocalBenchmarkMeta(
  runId: string,
  benchmarkMeta: BenchmarkMetaPayload,
) {
  localBenchmarkMetaByRunId.set(runId, benchmarkMeta);
  const rows = Array.from(localBenchmarkMetaByRunId.entries()).map(
    ([id, meta]) => ({
      runId: id,
      benchmarkMeta: meta,
    }),
  );
  await writeCollection(LOCAL_BENCHMARK_META_FILE, rows);
}

async function persistBenchmarkMeta(params: {
  runId: string;
  benchmarkMeta: BenchmarkMetaPayload;
  sql: postgres.Sql | undefined;
}) {
  const { runId, benchmarkMeta, sql } = params;
  if (!sql) {
    await saveLocalBenchmarkMeta(runId, benchmarkMeta);
    return;
  }

  const normalizedMeta = JSON.parse(JSON.stringify(benchmarkMeta)) as Record<
    string,
    unknown
  >;

  await sql`
    UPDATE eval_runs
    SET benchmark_meta = ${sql.json(normalizedMeta as any)}
    WHERE id = ${runId}
  `;
}

type TestRunVersion = {
  runId: string;
  version: number;
  agentVersion: string;
  origin: "benchmark" | "pipeline" | "script" | "evaluation";
  status: string;
  createdAt: string;
  completedAt: string | null;
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  metricScores: Record<string, number>;
  avgLatencyMs: number | null;
  isComplete: boolean;
  completedCases: number;
  datasetSize: number;
};

type TestRunSeries = {
  id: string;
  identifier: string;
  projectId: string;
  turnType: "single-turn" | "multi-turn";
  sourceType: "dataset" | "benchmark";
  datasetId: string;
  datasetName: string;
  benchmark: BenchmarkMetaPayload | null;
  latestVersion: number;
  versionCount: number;
  latest: TestRunVersion;
  versions: TestRunVersion[];
};

function stableJson(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map(stableJson).join(",")}]`;
  }
  if (value && typeof value === "object") {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "null";
}

function testRunSeriesId(parts: unknown[]): string {
  return createHash("sha256")
    .update(stableJson(parts))
    .digest("hex")
    .slice(0, 20);
}

function inferTestRunOrigin(params: {
  benchmark: BenchmarkMetaPayload | null;
  agentUrl?: string;
}): TestRunVersion["origin"] {
  if (params.benchmark) return "benchmark";
  if (params.agentUrl === "local:workflow") return "pipeline";
  if (params.agentUrl === "inline://" || params.agentUrl?.startsWith("inline:")) {
    return "script";
  }
  return "evaluation";
}

// A run can be rerun (POST /runs/:runId/rerun-cases) if either the backend
// itself can call its agent again (a real agentUrl, not inline:///
// local:workflow — see inferTestRunOrigin) or the run stored the command
// that originally generated its outputs (client-executed benchmarks that
// opted into EvalSuiteOptions.sourceCommand).
// `agentUrl` is sometimes a real HTTP(S) endpoint the backend can call
// directly, and sometimes a label with no network meaning of its own —
// `"inline://"`, `"local:workflow"`, or (for evalSuite.run's connector-based
// runs, see suite-runner.ts) a stored *connector name* like
// "qwery-core local API". Only the former is safe to hand to `fetch()`.
function isCallableAgentUrl(agentUrl: string): boolean {
  try {
    const parsed = new URL(agentUrl);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function canRerunEvaluationRun(run: {
  agentUrl: string;
  sourceCommand?: unknown;
}): boolean {
  return Boolean(run.sourceCommand) || isCallableAgentUrl(run.agentUrl);
}

function mergeMetricScores(
  categoryScores: Record<string, number>,
  metricScores: Record<string, number>,
) {
  return { ...categoryScores, ...metricScores };
}

function inferSqlDifficulty(sql: string): string {
  const normalized = sql.toLowerCase();
  let complexity = 0;
  complexity += (normalized.match(/\bjoin\b/g) ?? []).length * 2;
  complexity += (normalized.match(/\bselect\b/g) ?? []).length - 1;
  complexity += /\bgroup\s+by\b/.test(normalized) ? 1 : 0;
  complexity += /\bhaving\b/.test(normalized) ? 1 : 0;
  complexity += /\bunion\b|\bintersect\b|\bexcept\b/.test(normalized) ? 2 : 0;
  if (complexity >= 5) return "Extra Hard";
  if (complexity >= 3) return "Hard";
  if (complexity >= 1) return "Medium";
  return "Simple";
}

// Mirrors the per-case goldenSql/difficulty derivation in
// GET /benchmarks/runs/:runId/detail, so a run's difficulty breakdown looks
// the same whether it's read from the list summary or the detail page.
function extractCaseGoldenSql(metadata: Record<string, unknown>): string {
  return String(
    metadata["spiderGoldenSql"] ??
      metadata["birdGoldenSql"] ??
      metadata["birdGroundTruthSql"] ??
      metadata["wikiSqlGoldenSql"] ??
      metadata["spider2LiteGoldenSql"] ??
      "",
  );
}

function extractCaseDifficulty(metadata: Record<string, unknown>): string {
  if (typeof metadata["benchmarkDifficulty"] === "string") {
    return metadata["benchmarkDifficulty"];
  }
  if (typeof metadata["difficulty"] === "string") {
    return metadata["difficulty"];
  }
  return inferSqlDifficulty(extractCaseGoldenSql(metadata));
}

// Case latency is recorded as metadata.durationMs (set by the run executor),
// not as a "latency_ms" entry in the metrics array — no benchmark run has
// ever produced one of those.
function extractCaseDurationMs(metadata: Record<string, unknown>): number | null {
  return typeof metadata["durationMs"] === "number" ? metadata["durationMs"] : null;
}

type TestRunResultRow = {
  runId: string;
  exampleId: string;
  metrics: Array<{
    metric: string;
    category: string;
    score: number;
    passed: boolean;
    value?: number | string | boolean;
    unit?: string;
  }>;
  metadata?: Record<string, unknown>;
  // Populated directly from eval_results.duration_ms (a plain column, cheap
  // to select) by the project-wide /test-runs listing query below, which
  // deliberately avoids pulling the full metadata JSONB. Falls back to
  // metadata.durationMs (via extractCaseDurationMs) for callers that already
  // have full rows in hand, e.g. the JSON-file storage backend.
  durationMs?: number | null;
};

type TestRunResultSummary = {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
  metricScores: Record<string, number>;
  avgLatencyMs: number | null;
  // Distinct example ids this run actually scored — the number of *rows* can
  // over- or under-count real coverage (a rerun case produces a second row
  // for the same example). Used to check completeness against the dataset's
  // real size, since a killed run's status never moves off "running".
  completedExampleIds: string[];
};

function primaryCaseMetric(row: TestRunResultRow) {
  return (
    row.metrics.find((metric) => metric.metric === "execution_accuracy") ??
    row.metrics.find((metric) => metric.metric === "bird_final_composite_score") ??
    row.metrics.find((metric) => metric.metric === "exact_match") ??
    null
  );
}

function summarizeTestRunResults(
  rows: TestRunResultRow[],
): Map<string, TestRunResultSummary> {
  const rowsByRunId = new Map<string, TestRunResultRow[]>();
  for (const row of rows) {
    const runRows = rowsByRunId.get(row.runId) ?? [];
    runRows.push(row);
    rowsByRunId.set(row.runId, runRows);
  }

  const summaries = new Map<string, TestRunResultSummary>();
  for (const [runId, runRows] of rowsByRunId.entries()) {
    const metricStats = new Map<string, { score: number; count: number }>();
    const latencyValues: number[] = [];
    const caseScores = runRows.map((row) => {
      for (const metric of row.metrics) {
        for (const key of new Set([metric.category, metric.metric])) {
          const current = metricStats.get(key) ?? { score: 0, count: 0 };
          current.score += metric.score;
          current.count += 1;
          metricStats.set(key, current);
        }
      }
      return row.metrics.length > 0
        ? row.metrics.reduce((sum, metric) => sum + metric.score, 0) /
            row.metrics.length
        : 0;
    });
    const difficultyStats = new Map<string, { passed: number; count: number }>();
    let passedCases = 0;
    for (const row of runRows) {
      const primary = primaryCaseMetric(row);
      const passed = primary
        ? primary.passed
        : row.metrics.length > 0 &&
          row.metrics.reduce((sum, metric) => sum + metric.score, 0) /
            row.metrics.length >=
            PASS_THRESHOLD;
      if (passed) passedCases += 1;

      const metadata = row.metadata ?? {};
      const durationMs = row.durationMs ?? extractCaseDurationMs(metadata);
      if (durationMs !== null) latencyValues.push(durationMs);

      const difficulty = extractCaseDifficulty(metadata);
      const bucket = difficultyStats.get(difficulty) ?? { passed: 0, count: 0 };
      bucket.count += 1;
      if (passed) bucket.passed += 1;
      difficultyStats.set(difficulty, bucket);
    }
    const metricScores = Object.fromEntries(
      Array.from(metricStats.entries()).map(([key, value]) => [
        key,
        value.count > 0 ? value.score / value.count : 0,
      ]),
    );
    // Difficulty pass rates are folded into metricScores under normalized
    // labels ("extra_hard", …) — the frontend's difficultyScore() already
    // looks them up there, it just never had real data to find before.
    const difficultyScores = Object.fromEntries(
      Array.from(difficultyStats.entries()).map(([label, value]) => [
        label.toLowerCase().replaceAll(" ", "_"),
        value.count > 0 ? value.passed / value.count : 0,
      ]),
    );
    summaries.set(runId, {
      totalCases: runRows.length,
      passedCases,
      failedCases: runRows.length - passedCases,
      passRate: runRows.length > 0 ? passedCases / runRows.length : 0,
      avgScore:
        caseScores.length > 0
          ? caseScores.reduce((sum, score) => sum + score, 0) /
            caseScores.length
          : 0,
      metricScores: { ...metricScores, ...difficultyScores },
      avgLatencyMs:
        latencyValues.length > 0
          ? latencyValues.reduce((sum, value) => sum + value, 0) /
            latencyValues.length
          : null,
      completedExampleIds: [...new Set(runRows.map((row) => row.exampleId))],
    });
  }
  return summaries;
}

// ─── Controller factory ───────────────────────────────────────────────────────

type EvalUseCases = {
  createDatasetFromTraces: CreateDatasetFromTracesUseCase;
  evaluateTracesDirectly: EvaluateTracesDirectlyUseCase;
  createDataset: CreateDatasetUseCase;
  updateDatasetSourceMetadata: UpdateDatasetSourceMetadataUseCase;
  uploadExamples: UploadExamplesUseCase;
  listDatasets: ListDatasetsUseCase;
  getDataset: GetDatasetUseCase;
  assessDatasetQuality: AssessDatasetQualityUseCase;
  startEvaluationRun: StartEvaluationRunUseCase;
  executeEvaluationRun: ExecuteEvaluationRunUseCase;
  rerunEvaluationCases: RerunEvaluationCasesUseCase;
  executeEvaluationInline: ExecuteEvaluationInlineUseCase;
  getEvaluationRun: GetEvaluationRunUseCase;
  listEvaluationRuns: ListEvaluationRunsUseCase;
  listEvaluationRunSummaries: ListEvaluationRunSummariesUseCase;
  listEvaluationResults: ListEvaluationResultsUseCase;
  compareVersions: CompareVersionsUseCase;
  // Optional until container wiring phase is completed
  createConversationDataset?: CreateConversationDatasetUseCase;
  uploadConversationExamples?: UploadConversationExamplesUseCase;
  listConversationDatasets?: ListConversationDatasetsUseCase;
  getConversationDataset?: GetConversationDatasetUseCase;
  startConversationEvalRun?: StartConversationEvalRunUseCase;
  executeConversationEvalInline?: ExecuteConversationEvalInlineUseCase;
  getConversationEvalRun?: GetConversationEvalRunUseCase;
  listConversationEvalRuns?: ListConversationEvalRunsUseCase;
  listConversationEvalRunSummaries?: ListConversationEvalRunSummariesUseCase;
  listConversationEvalResults?: ListConversationEvalResultsUseCase;
  compareConversationVersions?: CompareConversationVersionsUseCase;
};

// Reads an optional `{ exampleIds: string[] }` body without requiring one —
// callers that POST with no body (or a body without exampleIds) get
// `undefined`, preserving today's "execute the whole dataset" behavior.
async function parseOptionalExampleIds(c: Context): Promise<string[] | undefined> {
  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return undefined;
  }
  if (!body || typeof body !== "object") return undefined;
  const raw = (body as Record<string, unknown>)["exampleIds"];
  if (!Array.isArray(raw)) return undefined;
  const ids = raw.filter((id): id is string => typeof id === "string");
  return ids.length > 0 ? ids : undefined;
}

function parseNumber(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

function localOverallConfidence(
  rows: LocalInteractionEvalRow[],
): number | null {
  let overallConfidence: number | null = null;
  for (const row of rows) {
    const conf =
      typeof row.details?.["overall_confidence"] === "number"
        ? row.details["overall_confidence"]
        : null;
    if (conf !== null) {
      overallConfidence =
        overallConfidence === null ? conf : Math.max(overallConfidence, conf);
    }
  }
  return overallConfidence;
}

function localMetricThresholdMatches(
  rows: LocalInteractionEvalRow[],
  threshold: number | undefined,
  op: "lt" | "lte" | "gt" | "gte" | "eq" | undefined,
): boolean {
  if (threshold === undefined || op === undefined) return true;
  return rows.some((row) =>
    op === "lt"
      ? row.score < threshold
      : op === "lte"
        ? row.score <= threshold
        : op === "gt"
          ? row.score > threshold
          : op === "gte"
            ? row.score >= threshold
            : row.score === threshold,
  );
}

async function listLocalJudgeRows(qp: Record<string, string>) {
  const interactions = await listLocalInteractions();
  const evals = await listLocalInteractionEvals();
  const interactionById = new Map(
    interactions.map((row) => [String(row.id), row]),
  );
  const evalsByInteraction = new Map<string, LocalInteractionEvalRow[]>();

  for (const row of evals) {
    const key = String(row.interaction_id);
    const list = evalsByInteraction.get(key) ?? [];
    list.push(row);
    evalsByInteraction.set(key, list);
  }

  const metricThreshold = parseNumber(qp["metric_threshold"]);
  const metricOp = qp["metric_op"] as
    | "lt"
    | "lte"
    | "gt"
    | "gte"
    | "eq"
    | undefined;
  const from = qp["from"] ? new Date(qp["from"]).getTime() : null;
  const to = qp["to"] ? new Date(qp["to"]).getTime() : null;

  const rows = Array.from(evalsByInteraction.entries())
    .map(([interactionId, interactionEvals]) => {
      const interaction = interactionById.get(interactionId);
      if (!interaction) return null;
      return { interaction, interactionEvals };
    })
    .filter(
      (
        item,
      ): item is {
        interaction: LocalInteractionRow;
        interactionEvals: LocalInteractionEvalRow[];
      } => item !== null,
    )
    .filter(({ interaction, interactionEvals }) => {
      const latestEvalMs = Math.max(
        ...interactionEvals.map((row) => new Date(row.created_at).getTime()),
      );
      return (
        (!qp["task_type"] || interaction.task_type === qp["task_type"]) &&
        (!qp["env"] || interaction.env === qp["env"]) &&
        (!qp["app"] || interaction.app === qp["app"]) &&
        (!qp["agent"] || interaction.agent_name === qp["agent"]) &&
        (!qp["model"] || interaction.model_name === qp["model"]) &&
        (!qp["judge_model"] ||
          interactionEvals.some(
            (row) => row.judge_model === qp["judge_model"],
          )) &&
        (!qp["metric_name"] ||
          interactionEvals.some((row) =>
            String(row.metric_name)
              .toLowerCase()
              .includes(qp["metric_name"]!.toLowerCase()),
          )) &&
        localMetricThresholdMatches(
          interactionEvals,
          metricThreshold,
          metricOp,
        ) &&
        (from === null || latestEvalMs >= from) &&
        (to === null || latestEvalMs <= to)
      );
    })
    .map(({ interaction, interactionEvals }) => {
      const overallScore =
        interactionEvals.reduce((sum, row) => sum + row.score, 0) /
        Math.max(1, interactionEvals.length);
      const createdAt = interactionEvals
        .map((row) => row.created_at)
        .sort()
        .at(-1)!;
      return {
        id: String(interactionEvals[0]?.id ?? ""),
        interactionId: String(interaction.id),
        createdAt,
        taskType: interaction.task_type,
        env: interaction.env,
        app: interaction.app,
        agentName: interaction.agent_name,
        agentVersion: interaction.agent_version,
        modelName: interaction.model_name,
        modelVersion: interaction.model_version,
        judgeModel:
          interactionEvals.find((row) => row.judge_model)?.judge_model ?? "",
        overallScore,
        overallConfidence: localOverallConfidence(interactionEvals),
      };
    });

  const sortBy =
    (qp["sort_by"] as
      | "created_at"
      | "overall_score"
      | "overall_confidence"
      | undefined) ?? "created_at";
  const sortDir = (qp["sort_dir"] as "asc" | "desc" | undefined) ?? "desc";
  rows.sort((a, b) => {
    const left =
      sortBy === "overall_score"
        ? a.overallScore
        : sortBy === "overall_confidence"
          ? (a.overallConfidence ?? -1)
          : new Date(a.createdAt).getTime();
    const right =
      sortBy === "overall_score"
        ? b.overallScore
        : sortBy === "overall_confidence"
          ? (b.overallConfidence ?? -1)
          : new Date(b.createdAt).getTime();
    return sortDir === "asc" ? left - right : right - left;
  });

  return rows.slice(0, 500);
}

function hasConversationEvalUseCases(
  useCases: EvalUseCases,
): useCases is EvalUseCases & {
  createConversationDataset: CreateConversationDatasetUseCase;
  uploadConversationExamples: UploadConversationExamplesUseCase;
  listConversationDatasets: ListConversationDatasetsUseCase;
  getConversationDataset: GetConversationDatasetUseCase;
  startConversationEvalRun: StartConversationEvalRunUseCase;
  executeConversationEvalInline: ExecuteConversationEvalInlineUseCase;
  getConversationEvalRun: GetConversationEvalRunUseCase;
  listConversationEvalRuns: ListConversationEvalRunsUseCase;
  listConversationEvalRunSummaries: ListConversationEvalRunSummariesUseCase;
  listConversationEvalResults: ListConversationEvalResultsUseCase;
  compareConversationVersions: CompareConversationVersionsUseCase;
} {
  return Boolean(
    useCases.createConversationDataset &&
      useCases.uploadConversationExamples &&
      useCases.listConversationDatasets &&
      useCases.getConversationDataset &&
      useCases.startConversationEvalRun &&
      useCases.executeConversationEvalInline &&
      useCases.getConversationEvalRun &&
      useCases.listConversationEvalRuns &&
      useCases.listConversationEvalRunSummaries &&
      useCases.listConversationEvalResults &&
      useCases.compareConversationVersions,
  );
}

function conversationEvalUnavailable() {
  return {
    error:
      "Conversation evaluation routes are not wired yet. Complete container wiring phase first.",
  };
}

function formatUnknownError(err: unknown): string {
  if (err instanceof Error) {
    if (err.message && err.message.trim().length > 0) return err.message;
    const nestedErrors = (err as Error & { errors?: unknown[] }).errors;
    if (Array.isArray(nestedErrors) && nestedErrors.length > 0) {
      const nested = nestedErrors
        .map((e) => {
          if (e instanceof Error) return e.message || e.name || "Error";
          try {
            return JSON.stringify(e);
          } catch {
            return String(e);
          }
        })
        .filter((s) => s && s !== "{}")
        .join(" | ");
      if (nested) return `${err.name}: ${nested}`;
    }
    if (err.name && err.name.trim().length > 0) return err.name;
  }
  try {
    const serialized = JSON.stringify(err);
    if (serialized && serialized !== "{}") return serialized;
  } catch {
    // ignore
  }
  return "Internal error";
}

function toHttpError(
  err: unknown,
  defaultMessage = "Internal error",
): { status: 500 | 503; error: string } {
  if (err instanceof DatabaseConnectivityError || isTransientDbError(err)) {
    return {
      status: 503,
      error:
        err instanceof Error && err.message
          ? err.message
          : "Database temporarily unavailable. Please retry.",
    };
  }
  return {
    status: 500,
    error:
      err instanceof Error ? err.message || defaultMessage : defaultMessage,
  };
}

export function createEvaluationRoutes(
  useCases: EvalUseCases,
  sql: postgres.Sql | undefined,
  observabilityMetricStore: ObservabilityMetricStore,
  traceEvalStore?: TraceEvalStore,
) {
  const app = new Hono<{ Variables: AuthVariables }>();
  const traceEvals = traceEvalStore ?? new TraceEvalStore(sql);

  async function getAuthorizedDataset(c: any, datasetId: DatasetId) {
    const result = await useCases.getDataset.execute(datasetId);
    requireProjectAccess(c, result.dataset.projectId);
    return result;
  }

  // Deliberately does NOT go through getAuthorizedDataset: this only needs
  // the dataset row's projectId for the access check, and callers (e.g.
  // every run-detail endpoint, via getAuthorizedEvaluationRun) discard the
  // examples anyway. Loading every example first — including datasets with
  // tens of KB of embedded schema/context per example — just to check
  // authorization was dominating run-detail latency for large datasets.
  async function authorizeDataset(c: any, datasetId: DatasetId) {
    const dataset = await useCases.getDataset.executeDatasetOnly(datasetId);
    requireProjectAccess(c, dataset.projectId);
  }

  async function getAuthorizedEvaluationRun(c: any, runId: EvaluationRunId) {
    const run = await useCases.getEvaluationRun.execute(runId);
    await authorizeDataset(c, run.datasetId);
    return run;
  }

  async function getAuthorizedConversationDataset(
    c: any,
    datasetId: ConversationDatasetId,
  ) {
    if (!hasConversationEvalUseCases(useCases)) {
      throw new ConversationDatasetNotFoundError(datasetId);
    }
    const result = await useCases.getConversationDataset.execute(datasetId);
    requireProjectAccess(c, result.dataset.projectId);
    return result;
  }

  async function authorizeConversationDataset(
    c: any,
    datasetId: ConversationDatasetId,
  ) {
    await getAuthorizedConversationDataset(c, datasetId);
  }

  async function getAuthorizedConversationRun(
    c: any,
    runId: ConversationEvalRunId,
  ) {
    if (!hasConversationEvalUseCases(useCases)) {
      throw new ConversationEvalRunNotFoundError(runId);
    }
    const run = await useCases.getConversationEvalRun.execute(runId);
    await authorizeConversationDataset(c, run.datasetId);
    return run;
  }

  // ── Datasets ──────────────────────────────────────────────────────────────

  // ── Direct trace evaluation ───────────────────────────────────────────────

  app.post(
    "/evaluate-traces",
    zValidator("json", evaluateTracesDirectlySchema),
    async (c) => {
      const body = c.req.valid("json");
      const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
      try {
        const result = await useCases.evaluateTracesDirectly.execute({
          apiKey,
          items: body.items,
          metrics: body.metrics,
        });
        // Persist each result for later retrieval
        await Promise.all(
          result.results.map((r) =>
            traceEvals.save({
              traceId: r.traceId,
              savedAt: new Date().toISOString(),
              metrics: r.metrics,
              score: r.score,
              passed: r.passed,
              agentOutput: r.agentOutput,
              goldenOutput: r.goldenOutput,
              inputPreview: r.inputPreview,
              error: r.error,
            }).catch(() => {
              /* non-fatal */
            }),
          ),
        );
        return c.json(result);
      } catch (err) {
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post(
    "/compute-observability-metrics",
    zValidator("json", computeObservabilityMetricsSchema),
    async (c) => {
      const body = c.req.valid("json");
      requireProjectAccess(c, body.projectId);
      const llmMetrics = new Set([
        "faithfulness",
        "relevance",
        "instruction_adherence",
        "reasoning_quality",
        "context_precision",
        "context_recall",
        "agentic_planning_quality",
        "session_satisfaction_proxy",
        "consistency",
        "context_retention",
      ]);
      if (body.metrics.some((metric) => llmMetrics.has(metric))) {
        return c.json(
          {
            error:
              "LLM-judged metrics require a configured integration and a confirmed cost estimate.",
            setupPath: `/dashboard/projects/default/integrations`,
          },
          409,
        );
      }
      if (body.level === "span") {
        const response = {
          results: body.items.map((item) => ({
            id: item.id,
            metrics: computeSpanMetrics({ spans: item.spans, metrics: body.metrics }),
          })),
        };
        await observabilityMetricStore.saveResults({
          projectId: body.projectId,
          level: body.level,
          results: response.results,
        });
        return c.json(response);
      }
      if (body.level === "trace") {
        const response = {
          results: body.items.map((item) => ({
            id: item.id,
            metrics: computeTraceMetrics({
              goldenOutput: item.goldenOutput,
              agentOutput: item.agentOutput,
              trace: item.trace,
              metrics: body.metrics,
            }),
          })),
        };
        await observabilityMetricStore.saveResults({
          projectId: body.projectId,
          level: body.level,
          results: response.results,
        });
        return c.json(response);
      }
      const response = {
        results: body.items.map((item) => ({
          id: item.id,
          metrics: computeSessionMetrics({
            session: item.session,
            metrics: body.metrics,
          }),
        })),
      };
      await observabilityMetricStore.saveResults({
        projectId: body.projectId,
        level: body.level,
        results: response.results,
      });
      return c.json(response);
    },
  );

  app.get("/observability-metrics", async (c) => {
    const projectId = c.req.query("projectId");
    const level = c.req.query("level") as ObservabilityLevel | undefined;
    if (!projectId || !level || !["span", "trace", "session"].includes(level)) {
      return c.json({ error: "projectId and a valid level are required." }, 400);
    }
    requireProjectAccess(c, projectId);
    return c.json({
      results: await observabilityMetricStore.listResults(projectId, level),
    });
  });

  app.get("/traces/:traceId/eval", async (c) => {
    const traceId = c.req.param("traceId");
    const saved = await traceEvals.load(traceId);
    if (!saved) return c.json({ result: null });
    return c.json({ result: saved });
  });

  // ── LLM judge views ──────────────────────────────────────────────────────────

  const llmJudge = new Hono();

  llmJudge.get("/interactions", async (c) => {
    if (!sql) {
      const rows = await listLocalJudgeRows(c.req.query());
      return c.json({ rows });
    }

    const qp = c.req.query();
    const sortBy =
      (qp["sort_by"] as
        | "created_at"
        | "overall_score"
        | "overall_confidence"
        | undefined) ?? "created_at";
    const sortDir = (qp["sort_dir"] as "asc" | "desc" | undefined) ?? "desc";

    const metricThreshold = parseNumber(qp["metric_threshold"]);
    const metricOp =
      (qp["metric_op"] as "lt" | "lte" | "gt" | "gte" | "eq" | undefined) ??
      undefined;
    try {
      const rows = await sql<
        {
          interaction_id: string;
          eval_id: string;
          task_type: string;
          env: string;
          app: string;
          agent_name: string;
          agent_version: string;
          model_name: string;
          model_version: string | null;
          judge_model: string | null;
          created_at: Date;
          overall_score: number;
          overall_confidence: number | null;
        }[]
      >`
      SELECT
        MIN(e.id)      AS eval_id,
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version,
        MAX(e.judge_model)                       AS judge_model,
        MAX(e.created_at)                        AS created_at,
        AVG(e.score)                             AS overall_score,
        MAX(
          CASE
            WHEN (e.details->>'overall_confidence') IS NULL
            THEN NULL
            ELSE (e.details->>'overall_confidence')::double precision
          END
        )                                        AS overall_confidence
      FROM interaction_evals e
      JOIN interactions i ON i.id = e.interaction_id
      WHERE (${qp["task_type"] ?? null}::text IS NULL OR i.task_type = ${
        qp["task_type"] ?? null
      })
        AND (${qp["env"] ?? null}::text IS NULL OR i.env = ${qp["env"] ?? null})
        AND (${qp["app"] ?? null}::text IS NULL OR i.app = ${qp["app"] ?? null})
        AND (${qp["agent"] ?? null}::text IS NULL OR i.agent_name = ${
          qp["agent"] ?? null
        })
        AND (${qp["model"] ?? null}::text IS NULL OR i.model_name = ${
          qp["model"] ?? null
        })
        AND (${
          qp["judge_model"] ?? null
        }::text IS NULL OR e.judge_model = ${qp["judge_model"] ?? null})
        AND (${qp["metric_name"] ?? null}::text IS NULL OR e.metric_name ILIKE ${
          qp["metric_name"]
            ? `%${qp["metric_name"]}%`
            : (null as unknown as string)
        })
        AND (${metricThreshold ?? null}::double precision IS NULL OR ${
          metricOp === "lt"
            ? sql`e.score < ${metricThreshold}`
            : metricOp === "lte"
              ? sql`e.score <= ${metricThreshold}`
              : metricOp === "gt"
                ? sql`e.score > ${metricThreshold}`
                : metricOp === "gte"
                  ? sql`e.score >= ${metricThreshold}`
                  : metricOp === "eq"
                    ? sql`e.score = ${metricThreshold}`
                    : sql`TRUE`
        })
        AND (${qp["from"] ?? null}::timestamptz IS NULL OR e.created_at >= ${
          qp["from"] ?? null
        }::timestamptz)
        AND (${qp["to"] ?? null}::timestamptz IS NULL OR e.created_at <= ${
          qp["to"] ?? null
        }::timestamptz)
      GROUP BY
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version
      ORDER BY ${
        sortBy === "overall_score"
          ? sql`overall_score`
          : sortBy === "overall_confidence"
            ? sql`overall_confidence`
            : sql`created_at`
      } ${sql.unsafe(sortDir === "asc" ? "ASC" : "DESC")}
      LIMIT 500
    `;

      return c.json({
        rows: rows.map((row) => ({
          id: row.eval_id,
          interactionId: row.interaction_id,
          createdAt: row.created_at.toISOString(),
          taskType: row.task_type,
          env: row.env,
          app: row.app,
          agentName: row.agent_name,
          agentVersion: row.agent_version,
          modelName: row.model_name,
          modelVersion: row.model_version,
          judgeModel: row.judge_model ?? "",
          overallScore: row.overall_score,
          overallConfidence: row.overall_confidence,
        })),
      });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  llmJudge.get("/interactions/:interactionId", async (c) => {
    if (!sql) {
      const interactionId = c.req.param("interactionId");
      const interaction = await getLocalInteraction(interactionId);
      const rows = await getLocalInteractionEvals(interactionId);

      if (!interaction || !rows.length) {
        return c.json({ detail: null }, 404);
      }

      const rubric = getRubric(interaction.task_type);
      let systemPrompt = "";
      let userPrompt = "";

      if (rubric) {
        const prompt = rubric.buildPrompt({
          id: interaction.id,
          timestamp: new Date(interaction.created_at),
          tenantId: interaction.tenant_id,
          app: interaction.app,
          env: interaction.env,
          agentName: interaction.agent_name,
          agentVersion: interaction.agent_version,
          modelName: interaction.model_name,
          modelVersion: interaction.model_version,
          sessionId: interaction.session_id,
          turnIndex: interaction.turn_index,
          taskType: interaction.task_type,
          payload: interaction.payload,
        });
        systemPrompt = prompt.system;
        userPrompt = prompt.user;
      }

      const metrics = rows.map((row) => ({
        metricName: row.metric_name,
        score: row.score,
        label: row.label,
        reason: row.reason,
        details: row.details ?? {},
      }));

      return c.json({
        detail: {
          interactionId: String(interaction.id),
          createdAt: rows[0]!.created_at,
          taskType: interaction.task_type,
          env: interaction.env,
          app: interaction.app,
          agentName: interaction.agent_name,
          agentVersion: interaction.agent_version,
          modelName: interaction.model_name,
          modelVersion: interaction.model_version,
          rubricId: rubric?.id ?? rows[0]!.rubric_id,
          rubricVersion: rubric?.version ?? rows[0]!.rubric_version,
          judgeModel: rows[0]!.judge_model ?? "",
          systemPrompt,
          userPrompt,
          metrics,
          overallConfidence: localOverallConfidence(rows),
          rawResponse: null,
        },
      });
    }

    const interactionId = c.req.param("interactionId");
    try {
      const rows = await sql<
        {
          interaction_id: string;
          task_type: string;
          env: string;
          app: string;
          agent_name: string;
          agent_version: string;
          model_name: string;
          model_version: string | null;
          payload: unknown;
          rubric_id: string;
          rubric_version: string;
          judge_model: string | null;
          metric_name: string;
          score: number;
          label: string | null;
          reason: string | null;
          details: Record<string, unknown>;
          created_at: Date;
        }[]
      >`
      SELECT
        e.interaction_id,
        i.task_type,
        i.env,
        i.app,
        i.agent_name,
        i.agent_version,
        i.model_name,
        i.model_version,
        i.payload,
        e.rubric_id,
        e.rubric_version,
        e.judge_model,
        e.metric_name,
        e.score,
        e.label,
        e.reason,
        e.details,
        e.created_at
      FROM interaction_evals e
      JOIN interactions i ON i.id = e.interaction_id
      WHERE e.interaction_id = ${interactionId}
      ORDER BY e.metric_name ASC
    `;

      if (!rows.length) {
        return c.json({ detail: null }, 404);
      }

      const first = rows[0];
      const rubric = getRubric(first.task_type);

      let systemPrompt = "";
      let userPrompt = "";

      if (rubric) {
        const prompt = rubric.buildPrompt({
          id: first.interaction_id as InteractionId,
          timestamp: first.created_at,
          tenantId: null,
          app: first.app,
          env: first.env as InteractionEnv,
          agentName: first.agent_name,
          agentVersion: first.agent_version,
          modelName: first.model_name,
          modelVersion: first.model_version,
          sessionId: null,
          turnIndex: null,
          taskType: first.task_type,
          payload: first.payload,
        });
        systemPrompt = prompt.system;
        userPrompt = prompt.user;
      }

      let overallConfidence: number | null = null;
      const metrics = rows.map((row) => {
        const details = row.details ?? {};
        const conf =
          typeof (details as { overall_confidence?: unknown })
            .overall_confidence === "number"
            ? (details as { overall_confidence: number }).overall_confidence
            : null;
        if (conf !== null) {
          overallConfidence =
            overallConfidence === null
              ? conf
              : Math.max(overallConfidence, conf);
        }
        return {
          metricName: row.metric_name,
          score: row.score,
          label: row.label,
          reason: row.reason,
          details,
        };
      });

      return c.json({
        detail: {
          interactionId: first.interaction_id,
          createdAt: first.created_at.toISOString(),
          taskType: first.task_type,
          env: first.env,
          app: first.app,
          agentName: first.agent_name,
          agentVersion: first.agent_version,
          modelName: first.model_name,
          modelVersion: first.model_version,
          rubricId: rubric?.id ?? first.rubric_id,
          rubricVersion: rubric?.version ?? first.rubric_version,
          judgeModel: first.judge_model ?? "",
          systemPrompt,
          userPrompt,
          metrics,
          overallConfidence,
          rawResponse: null,
        },
      });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  llmJudge.post(
    "/evaluations/bulk-delete",
    zValidator(
      "json",
      z.object({
        ids: z.array(z.string().min(1)).min(1),
      }),
    ),
    async (c) => {
      if (!sql) {
        const body = c.req.valid("json");
        const deleted = await deleteLocalInteractionEvalGroups(body.ids);
        return c.json({ deleted });
      }
      const body = c.req.valid("json");
      const ids = body.ids;
      try {
        const result = await sql<[{ deleted: number }]>`
          WITH targets AS (
            SELECT DISTINCT interaction_id
            FROM interaction_evals
            WHERE id = ANY(${ids})
          ),
          deleted AS (
            DELETE FROM interaction_evals
            WHERE interaction_id IN (SELECT interaction_id FROM targets)
            RETURNING 1
          )
          SELECT COUNT(*)::int AS deleted FROM deleted
        `;
        return c.json({ deleted: result[0]?.deleted ?? 0 });
      } catch (err) {
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  app.route("/llm-judge", llmJudge);

  // ── Conversation evaluation routes ─────────────────────────────────────────

  const conversations = new Hono();

  conversations.delete("/datasets", async (c) => {
    const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
    const providedKey = c.req.header("x-dashboard-api-key") ?? "";
    if (providedKey !== apiKey) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    requireProjectAccess(c, projectId);

    if (!sql) {
      await writeCollection("conversation-datasets.json", []);
      await writeCollection("conversation-examples.json", []);
      await writeCollection("conversation-eval-runs.json", []);
      await writeCollection("conversation-eval-results.json", []);
      return c.json({
        deleted: {
          datasets: "all",
          projectId: projectId ?? null,
          mode: "json-file",
        },
      });
    }

    try {
      const result = await sql<
        [{ deletedDatasets: number; deletedRuns: number }]
      >`
        WITH target_datasets AS (
          SELECT id
          FROM conversation_datasets
          WHERE (${projectId}::text IS NULL OR project_id = ${projectId})
        ),
        deleted_runs AS (
          DELETE FROM conversation_eval_runs
          WHERE dataset_id IN (SELECT id FROM target_datasets)
          RETURNING 1
        ),
        deleted_datasets AS (
          DELETE FROM conversation_datasets
          WHERE id IN (SELECT id FROM target_datasets)
          RETURNING 1
        )
        SELECT
          (SELECT COUNT(*)::int FROM deleted_datasets) AS "deletedDatasets",
          (SELECT COUNT(*)::int FROM deleted_runs) AS "deletedRuns"
      `;

      return c.json({
        deleted: {
          datasets: result[0]?.deletedDatasets ?? 0,
          runs: result[0]?.deletedRuns ?? 0,
          projectId: projectId ?? null,
          mode: "postgres",
        },
      });
    } catch (err) {
      const mapped = toHttpError(err, formatUnknownError(err));
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.post(
    "/datasets",
    zValidator("json", createConversationDatasetSchema),
    async (c) => {
      if (!hasConversationEvalUseCases(useCases)) {
        return c.json(conversationEvalUnavailable(), 501);
      }
      const body = c.req.valid("json");
      requireProjectAccess(c, body.projectId ?? "default");
      try {
        const dataset = await useCases.createConversationDataset.execute({
          projectId: body.projectId,
          name: body.name,
          description: body.description,
          sourceType: body.sourceType,
          sourceMetadata: body.sourceMetadata,
        });
        return c.json(dataset, 201);
      } catch (err) {
        const mapped = toHttpError(err, formatUnknownError(err));
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  conversations.get("/datasets", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    try {
      const projectId = c.req.query("projectId");
      requireOptionalProjectAccess(c, projectId);
      const datasets =
        await useCases.listConversationDatasets.execute(projectId);
      return c.json({ datasets });
    } catch (err) {
      const mapped = toHttpError(err, formatUnknownError(err));
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.get("/datasets/:datasetId", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const id = c.req.param("datasetId") as ConversationDatasetId;
    const startedAt = performance.now();
    try {
      const result = await getAuthorizedConversationDataset(c, id);
      console.info("[evaluation] conversation dataset detail loaded", {
        datasetId: id,
        exampleCount: result.examples.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return c.json(result);
    } catch (err) {
      console.warn("[evaluation] conversation dataset detail failed", {
        datasetId: id,
        durationMs: Math.round(performance.now() - startedAt),
      });
      if (err instanceof ConversationDatasetNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.post(
    "/datasets/:datasetId/examples",
    zValidator("json", uploadConversationExamplesSchema),
    async (c) => {
      if (!hasConversationEvalUseCases(useCases)) {
        return c.json(conversationEvalUnavailable(), 501);
      }
      const id = c.req.param("datasetId") as ConversationDatasetId;
      const body = c.req.valid("json");
      try {
        await authorizeConversationDataset(c, id);
        const examples = await useCases.uploadConversationExamples.execute({
          datasetId: id,
          examples: body.examples.map((example) => ({
            versionId: example.versionId,
            turns: example.turns,
            metadata: example.metadata,
          })),
        });
        return c.json({ count: examples.length, examples }, 201);
      } catch (err) {
        if (err instanceof ConversationDatasetNotFoundError) {
          return c.json({ error: err.message }, 404);
        }
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  conversations.get("/runs", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const datasetId = c.req.query("datasetId");
    const projectId = c.req.query("projectId");
    try {
      if (datasetId) {
        await authorizeConversationDataset(c, datasetId as ConversationDatasetId);
      } else if (projectId) {
        requireProjectAccess(c, projectId);
      } else {
        return c.json({ error: "projectId or datasetId is required." }, 400);
      }
      const datasetIds =
        !datasetId && projectId
          ? (await useCases.listConversationDatasets.execute(projectId)).map(
              (dataset) => dataset.id,
            )
          : undefined;
      const runs = await useCases.listConversationEvalRuns.execute(
        datasetId
          ? { datasetId }
          : datasetIds !== undefined
            ? { datasetIds }
            : undefined,
      );
      return c.json({ runs });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.get("/runs/summaries", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const datasetId = c.req.query("datasetId");
    const projectId = c.req.query("projectId");
    const limit = parseNumber(c.req.query("limit")) ?? 6;
    try {
      if (datasetId) {
        await authorizeConversationDataset(c, datasetId as ConversationDatasetId);
      } else if (projectId) {
        requireProjectAccess(c, projectId);
      } else {
        return c.json({ error: "projectId or datasetId is required." }, 400);
      }
      const summaries = await useCases.listConversationEvalRunSummaries.execute(
        {
          datasetId,
          projectId,
          limit,
        },
      );
      return c.json({ summaries });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.post(
    "/runs",
    zValidator("json", startConversationRunSchema),
    async (c) => {
      if (!hasConversationEvalUseCases(useCases)) {
        return c.json(conversationEvalUnavailable(), 501);
      }
      const body = c.req.valid("json");
      try {
        await authorizeConversationDataset(c, body.datasetId as ConversationDatasetId);
        const run = await useCases.startConversationEvalRun.execute({
          datasetId: body.datasetId as ConversationDatasetId,
          agentVersion: body.agentVersion,
          perTurnMetrics: body.perTurnMetrics,
          conversationMetrics: [
            ...new Set([
              ...body.conversationMetrics,
              ...body.sessionMetrics,
            ]),
          ],
        });
        return c.json(run, 201);
      } catch (err) {
        if (err instanceof ConversationDatasetNotFoundError) {
          return c.json({ error: err.message }, 404);
        }
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  conversations.post(
    "/runs/:runId/execute-inline",
    zValidator("json", executeConversationInlineSchema),
    async (c) => {
      if (!hasConversationEvalUseCases(useCases)) {
        return c.json(conversationEvalUnavailable(), 501);
      }
      const runId = c.req.param("runId") as ConversationEvalRunId;
      const body = c.req.valid("json");
      try {
        await getAuthorizedConversationRun(c, runId);
        const result = await useCases.executeConversationEvalInline.execute({
          runId,
          outputs: body.outputs.map((output) => ({
            exampleId: output.exampleId,
            session: output.session,
            stopReason: output.stopReason,
            turns: output.turns.map((turn) => ({
              agentResponse: turn.agentResponse ?? turn.generatedOutput ?? "",
              durationMs: turn.durationMs,
              messages: turn.messages,
              toolCalls: turn.toolCalls,
              stateBefore: turn.stateBefore,
              stateAfter: turn.stateAfter,
              goalProgress: turn.goalProgress,
              customMetrics: turn.customMetrics,
              trace: turn.trace,
            })),
          })),
        });
        return c.json({
          ...result,
          results: result.results.map((caseResult) => ({
            ...caseResult,
            turns: caseResult.turns.map((turn) => ({
              ...turn,
              input: turn.userMessage,
              generatedOutput: turn.agentResponse,
              groundTruth: turn.goldenResponse,
            })),
          })),
        });
      } catch (err) {
        if (err instanceof ConversationEvalRunNotFoundError) {
          return c.json({ error: err.message }, 404);
        }
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  conversations.get("/runs/compare", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const datasetName = c.req.query("datasetName");
    const versionA = c.req.query("versionA");
    const versionB = c.req.query("versionB");
    if (!datasetName || !versionA || !versionB) {
      return c.json(
        {
          error:
            "datasetName, versionA, and versionB query params are required",
        },
        400,
      );
    }
    try {
      const result = await useCases.compareConversationVersions.execute({
        datasetName,
        versionA,
        versionB,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof ConversationDatasetNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      if (err instanceof ConversationEvalRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.get("/runs/:runId", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const runId = c.req.param("runId") as ConversationEvalRunId;
    try {
      const run = await getAuthorizedConversationRun(c, runId);
      return c.json(run);
    } catch (err) {
      if (err instanceof ConversationEvalRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  conversations.get("/runs/:runId/results", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const runId = c.req.param("runId") as ConversationEvalRunId;
    try {
      await getAuthorizedConversationRun(c, runId);
      const results = await useCases.listConversationEvalResults.execute(runId);
      return c.json({ results });
    } catch (err) {
      if (err instanceof ConversationEvalRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  // Per-case detail for a multi-turn run — ConversationEvalResult already embeds
  // each turn's userMessage/agentResponse/goldenResponse/turnMetrics plus
  // conversation-level metrics, so this is mostly a pass-through with a summary.
  conversations.get("/runs/:runId/detail", async (c) => {
    if (!hasConversationEvalUseCases(useCases)) {
      return c.json(conversationEvalUnavailable(), 501);
    }
    const runId = c.req.param("runId") as ConversationEvalRunId;
    try {
      const run = await getAuthorizedConversationRun(c, runId);
      const { dataset, examples } = await getAuthorizedConversationDataset(
        c,
        run.datasetId,
      );
      const results = await useCases.listConversationEvalResults.execute(runId);
      const completeness = computeRunCompleteness(
        examples.map((example) => example.id),
        results.map((result) => result.exampleId),
      );

      const toCaseMetric = (metric: {
        metric: string;
        category?: string;
        score: number;
        passed: boolean;
        detail?: string;
      }) => ({
        name: metric.metric,
        category: metric.category ?? "",
        score: metric.score,
        passed: metric.passed,
        detail: metric.detail ?? null,
        details: null,
      });

      const cases = results.map((result, index) => ({
        id: result.id,
        exampleId: result.exampleId,
        index: index + 1,
        turns: result.turns.map((turn) => ({
          turnIndex: turn.turnIndex,
          userMessage: turn.userMessage,
          agentResponse: turn.agentResponse,
          goldenResponse: turn.goldenResponse,
          turnMetrics: turn.turnMetrics.map(toCaseMetric),
          turnScore: turn.turnScore,
          durationMs: turn.durationMs,
          error: turn.error ?? null,
        })),
        conversationMetrics: result.conversationMetrics.map(toCaseMetric),
        overallScore: result.overallScore,
        passed: result.passed,
      }));

      const metricBuckets = new Map<
        string,
        { category: string; total: number; passed: number; count: number }
      >();
      for (const item of cases) {
        for (const metric of item.conversationMetrics) {
          const bucket = metricBuckets.get(metric.name) ?? {
            category: metric.category,
            total: 0,
            passed: 0,
            count: 0,
          };
          bucket.total += metric.score;
          bucket.passed += metric.passed ? 1 : 0;
          bucket.count += 1;
          metricBuckets.set(metric.name, bucket);
        }
      }

      const passed = cases.filter((item) => item.passed).length;

      return c.json({
        run: {
          id: run.id,
          datasetId: run.datasetId,
          datasetName: dataset.name,
          agentVersion: run.agentVersion,
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          completedAt: run.completedAt?.toISOString() ?? null,
          isComplete: completeness.isComplete,
          completedCases: completeness.completedCases,
          datasetSize: completeness.totalCases,
        },
        summary: {
          totalCases: cases.length,
          passedCases: passed,
          failedCases: cases.length - passed,
          passRate: cases.length > 0 ? passed / cases.length : 0,
          avgScore:
            cases.length > 0
              ? cases.reduce((sum, item) => sum + item.overallScore, 0) / cases.length
              : 0,
        },
        metrics: Array.from(metricBuckets.entries())
          .map(([name, bucket]) => ({
            name,
            category: bucket.category,
            avgScore: bucket.count > 0 ? bucket.total / bucket.count : 0,
            passRate: bucket.count > 0 ? bucket.passed / bucket.count : 0,
            count: bucket.count,
          }))
          .sort((left, right) => right.avgScore - left.avgScore),
        cases,
      });
    } catch (err) {
      if (err instanceof ConversationEvalRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  app.route("/conversations", conversations);

  // ── From-traces dataset ───────────────────────────────────────────────────

  app.post(
    "/datasets/from-traces",
    zValidator("json", createDatasetFromTracesSchema),
    async (c) => {
      const body = c.req.valid("json");
      const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
      requireProjectAccess(c, body.projectId ?? "default");
      try {
        const result = await useCases.createDatasetFromTraces.execute({
          projectId: body.projectId,
          name: body.name,
          description: body.description,
          apiKey,
          examples: body.examples,
        });
        return c.json(
          { dataset: result.dataset, exampleCount: result.examples.length },
          201,
        );
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );

  app.post("/datasets", zValidator("json", createDatasetSchema), async (c) => {
    const body = c.req.valid("json");
    requireProjectAccess(c, body.projectId ?? "default");
    try {
      const dataset = await useCases.createDataset.execute({
        projectId: body.projectId,
        name: body.name,
        description: body.description,
        sourceType: body.sourceType,
        sourceMetadata: body.sourceMetadata,
        currentVersionId: body.currentVersionId,
      });
      return c.json(dataset, 201);
    } catch (err: any) {
      if (err.message && err.message.includes("already exists")) {
        return c.json({ error: err.message }, 409);
      }
      return c.json(
        { error: err instanceof Error ? err.message : "Internal error" },
        500,
      );
    }
  });

  app.get("/datasets", async (c) => {
    const projectId = c.req.query("projectId");
    requireOptionalProjectAccess(c, projectId);
    const datasets = await useCases.listDatasets.execute(projectId);
    return c.json({ datasets });
  });

  app.get("/datasets/:datasetId", async (c) => {
    const id = c.req.param("datasetId") as DatasetId;
    const startedAt = performance.now();
    try {
      const result = await getAuthorizedDataset(c, id);
      console.info("[evaluation] dataset detail loaded", {
        datasetId: id,
        exampleCount: result.examples.length,
        durationMs: Math.round(performance.now() - startedAt),
      });
      return c.json(result);
    } catch (err) {
      console.warn("[evaluation] dataset detail failed", {
        datasetId: id,
        durationMs: Math.round(performance.now() - startedAt),
      });
      if (err instanceof DatasetNotFoundError)
        return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  app.patch(
    "/datasets/:datasetId/source-metadata",
    zValidator("json", updateDatasetSourceMetadataSchema),
    async (c) => {
      const id = c.req.param("datasetId") as DatasetId;
      const body = c.req.valid("json");
      try {
        await authorizeDataset(c, id);
        const dataset = await useCases.updateDatasetSourceMetadata.execute({
          datasetId: id,
          sourceMetadata: body.sourceMetadata,
        });
        return c.json(dataset);
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        throw err;
      }
    },
  );

  app.delete("/datasets", async (c) => {
    const apiKey = process.env["DASHBOARD_API_KEY"] ?? "local-dev";
    const providedKey = c.req.header("x-dashboard-api-key") ?? "";
    if (providedKey !== apiKey) {
      return c.json({ error: "Unauthorized" }, 401);
    }

    const projectId = c.req.query("projectId");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    requireProjectAccess(c, projectId);

    // Local dev (JSON file store): clear dataset+example+run+result files.
    if (!sql) {
      await writeCollection("datasets.json", []);
      await writeCollection("examples.json", []);
      await writeCollection("evaluation-runs.json", []);
      await writeCollection("evaluation-results.json", []);
      return c.json({
        deleted: {
          datasets: "all",
          projectId: projectId ?? null,
          mode: "json-file",
        },
      });
    }

    try {
      // Order matters because of FK constraints:
      // - delete runs first (results cascade via run_id)
      // - delete datasets (examples cascade via dataset_id)
      const result = await sql<
        [{ deletedDatasets: number; deletedRuns: number }]
      >`
        WITH target_datasets AS (
          SELECT id
          FROM eval_datasets
          WHERE (${projectId}::text IS NULL OR project_id = ${projectId})
        ),
        deleted_runs AS (
          DELETE FROM eval_runs
          WHERE dataset_id IN (SELECT id FROM target_datasets)
          RETURNING 1
        ),
        deleted_datasets AS (
          DELETE FROM eval_datasets
          WHERE id IN (SELECT id FROM target_datasets)
          RETURNING 1
        )
        SELECT
          (SELECT COUNT(*)::int FROM deleted_datasets) AS "deletedDatasets",
          (SELECT COUNT(*)::int FROM deleted_runs) AS "deletedRuns"
      `;

      return c.json({
        deleted: {
          datasets: result[0]?.deletedDatasets ?? 0,
          runs: result[0]?.deletedRuns ?? 0,
          projectId: projectId ?? null,
          mode: "postgres",
        },
      });
    } catch (err) {
      return c.json(
        { error: err instanceof Error ? err.message : "Internal error" },
        500,
      );
    }
  });

  app.post(
    "/datasets/:datasetId/examples",
    zValidator("json", uploadExamplesSchema),
    async (c) => {
      const id = c.req.param("datasetId") as DatasetId;
      const body = c.req.valid("json");
      try {
        await authorizeDataset(c, id);
        const examples = await useCases.uploadExamples.execute({
          datasetId: id,
          examples: body.examples.map((example) => ({
            versionId: example.versionId,
            input: example.input,
            output: example.output,
            context:
              typeof example.context === "string"
                ? example.context
                : example.context
                  ? JSON.stringify(example.context)
                  : undefined,
            goldenOutput: example.groundTruth ?? example.goldenOutput!,
            metadata: example.metadata,
          })),
        });
        return c.json({ count: examples.length, examples }, 201);
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        throw err;
      }
    },
  );

  app.post(
    "/datasets/:datasetId/quality",
    zValidator("json", assessDatasetQualitySchema),
    async (c) => {
      const datasetId = c.req.param("datasetId") as DatasetId;
      const body = c.req.valid("json");
      try {
        await authorizeDataset(c, datasetId);
        const report = await useCases.assessDatasetQuality.execute({
          datasetId,
          metrics: body.metrics,
        });
        return c.json(report);
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );

  // ── Evaluation Runs ───────────────────────────────────────────────────────

  function seriesMatchesType(
    series: Pick<TestRunSeries, "turnType" | "sourceType">,
    type: "single-turn" | "multi-turn" | "benchmark",
  ): boolean {
    if (type === "benchmark") return series.sourceType === "benchmark";
    return series.turnType === type && series.sourceType !== "benchmark";
  }

  app.get("/test-runs", async (c) => {
    const projectId = c.req.query("projectId") ?? "default";
    requireProjectAccess(c, projectId);
    const warnings: string[] = [];
    const typeParam = c.req.query("type");
    const type =
      typeParam === "single-turn" ||
      typeParam === "multi-turn" ||
      typeParam === "benchmark"
        ? typeParam
        : "all";

    try {
      const datasets = await useCases.listDatasets.execute(projectId);
      const projectDatasetIds = new Set<string>(
        datasets.map((dataset) => dataset.id),
      );
      const runs = await useCases.listEvaluationRuns.execute({
        datasetIds: [...projectDatasetIds],
      });

      const [resultSummaryByRunId, benchmarkMetaByRunId] = await Promise.all([
        (async () => {
          if (!sql) {
            const rows = await readCollection<TestRunResultRow>(
              "evaluation-results.json",
            );
            return summarizeTestRunResults(rows);
          }
          // Deliberately NOT selecting er.metadata here: it's an unbounded
          // JSONB blob (avg ~38KB, some rows up to 19MB, across this one
          // project's benchmark results) and this query spans every run in
          // the project. Pulling it per-row for project-wide listing turned
          // a ~160ms query into 25-35s regardless of how narrowly the JSON
          // keys were projected (jsonb key extraction still has to detoast
          // the whole value) — see the fine-grained SQL metrics rollout.
          // duration_ms is a plain column (see migrations/*_eval_results_duration_ms.sql),
          // not part of metadata, so it's cheap to select here and gives the
          // list view real per-run avg latency instead of always-null.
          // Per-run difficulty detail is still accurate only on
          // GET /benchmarks/runs/:runId/detail, which is naturally bounded
          // to one run's results instead of the whole project's.
          const rows = await sql<
            {
              run_id: string;
              example_id: string;
              metrics: TestRunResultRow["metrics"];
              duration_ms: number | null;
            }[]
          >`
            SELECT er.run_id, er.example_id, er.metrics, er.duration_ms
            FROM eval_results er
            JOIN eval_runs r ON r.id = er.run_id
            JOIN eval_datasets d ON d.id = r.dataset_id
            WHERE d.project_id = ${projectId}
          `;
          return summarizeTestRunResults(
            rows.map((row) => ({
              runId: row.run_id,
              exampleId: row.example_id,
              metrics: row.metrics,
              durationMs: row.duration_ms,
            })),
          );
        })(),
        (async () => {
          if (!sql) {
            const allBenchmarkMeta = await listLocalBenchmarkMeta();
            const datasetIdByRunId = new Map<string, string>(
              runs.map((run) => [run.id, run.datasetId]),
            );
            return new Map(
              [...allBenchmarkMeta].filter(([runId]) => {
                const datasetId = datasetIdByRunId.get(runId);
                return datasetId ? projectDatasetIds.has(datasetId) : false;
              }),
            );
          }
          const rows = await sql<
            { id: string; benchmark_meta: BenchmarkMetaPayload | null }[]
          >`
            SELECT r.id, r.benchmark_meta
            FROM eval_runs r
            JOIN eval_datasets d ON d.id = r.dataset_id
            WHERE r.benchmark_meta IS NOT NULL
              AND d.project_id = ${projectId}
          `;
          return new Map(
            rows
              .filter((row) => row.benchmark_meta)
              .map((row) => [row.id, row.benchmark_meta!]),
          );
        })(),
      ]);

      const datasetById = new Map(datasets.map((dataset) => [dataset.id, dataset]));

      // Real dataset size per run's dataset, fetched once per unique dataset
      // (not per run) — the completeness check needs the true denominator,
      // since a run's status alone can't be trusted (a killed process never
      // moves off "running", leaving a partial run indistinguishable from a
      // healthy in-progress one by status alone).
      const uniqueDatasetIds = [
        ...new Set(
          runs
            .map((run) => run.datasetId)
            .filter((datasetId) => datasetById.has(datasetId)),
        ),
      ];
      const exampleIdsByDatasetId = new Map(
        await Promise.all(
          uniqueDatasetIds.map(async (datasetId) => {
            const exampleIds = await useCases.getDataset.executeIdsOnly(datasetId);
            return [datasetId, exampleIds] as const;
          }),
        ),
      );

      const grouped = new Map<
        string,
        Omit<TestRunSeries, "latestVersion" | "versionCount" | "latest"> & {
          versions: TestRunVersion[];
        }
      >();

      for (const run of runs) {
        const dataset = datasetById.get(run.datasetId);
        const benchmark = benchmarkMetaByRunId.get(run.id) ?? null;
        if (!dataset && !benchmark) continue;
        const fingerprint = testRunSeriesId(
          benchmark
            ? [
                projectId,
                "benchmark",
                benchmark.benchmarkId,
                benchmark.title,
                benchmark.variant,
                benchmark.filters,
              ]
            : [
                projectId,
                "single-turn",
                run.datasetId,
                dataset?.currentVersionId,
                run.metrics,
              ],
        );
        const summary = resultSummaryByRunId.get(run.id);
        const identifier =
          benchmark?.title ??
          (typeof dataset?.sourceMetadata["benchmarkTitle"] === "string"
            ? dataset.sourceMetadata["benchmarkTitle"]
            : dataset?.name) ??
          benchmark?.benchmarkId ??
          run.datasetId;
        const existing = grouped.get(fingerprint) ?? {
          id: fingerprint,
          identifier,
          projectId,
          turnType: "single-turn" as const,
          sourceType: benchmark ? ("benchmark" as const) : ("dataset" as const),
          datasetId: dataset?.id ?? run.datasetId,
          datasetName: dataset?.name ?? identifier,
          benchmark,
          versions: [],
        };
        // Falls back to trusting run.status only for the rare benchmark-meta
        // run with no resolvable dataset row (no examples to check coverage
        // against) — every run with a real dataset uses the robust check.
        const datasetExampleIds = exampleIdsByDatasetId.get(run.datasetId) ?? [];
        const completeness =
          datasetExampleIds.length > 0
            ? computeRunCompleteness(datasetExampleIds, summary?.completedExampleIds ?? [])
            : {
                isComplete: run.status === "completed",
                completedCases: summary?.totalCases ?? 0,
                totalCases: summary?.totalCases ?? 0,
              };
        existing.versions.push({
          runId: run.id,
          version: 0,
          agentVersion: run.agentVersion,
          origin: inferTestRunOrigin({
            benchmark,
            agentUrl: run.agentUrl,
          }),
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          completedAt: run.completedAt?.toISOString() ?? null,
          totalCases: summary?.totalCases ?? 0,
          passedCases: summary?.passedCases ?? 0,
          failedCases: summary?.failedCases ?? 0,
          passRate: summary?.passRate ?? 0,
          avgScore: summary?.avgScore ?? 0,
          metricScores: summary?.metricScores ?? {},
          avgLatencyMs: summary?.avgLatencyMs ?? null,
          isComplete: completeness.isComplete,
          completedCases: completeness.completedCases,
          datasetSize: completeness.totalCases,
        });
        grouped.set(fingerprint, existing);
      }

      if (hasConversationEvalUseCases(useCases)) {
        try {
          const conversationDatasets =
            await useCases.listConversationDatasets.execute(projectId);
          const conversationDatasetIds = conversationDatasets.map(
            (dataset) => dataset.id,
          );
          const [conversationRuns, conversationSummaries] = await Promise.all([
            useCases.listConversationEvalRuns.execute({
              datasetIds: conversationDatasetIds,
            }),
            useCases.listConversationEvalRunSummaries.execute({ projectId }),
          ]);
          const conversationDatasetById = new Map(
            conversationDatasets.map((dataset) => [dataset.id, dataset]),
          );
          const conversationSummaryByRunId = new Map(
            conversationSummaries.map((summary) => [summary.runId, summary]),
          );

          for (const run of conversationRuns) {
            const dataset = conversationDatasetById.get(run.datasetId);
            if (!dataset) continue;
            const fingerprint = testRunSeriesId([
              projectId,
              "multi-turn",
              run.datasetId,
              run.perTurnMetrics,
              run.conversationMetrics,
            ]);
            const summary = conversationSummaryByRunId.get(run.id);
            const existing = grouped.get(fingerprint) ?? {
              id: fingerprint,
              identifier: dataset.name,
              projectId,
              turnType: "multi-turn" as const,
              sourceType:
                dataset.sourceType === "benchmark"
                  ? ("benchmark" as const)
                  : ("dataset" as const),
              datasetId: dataset.id,
              datasetName: dataset.name,
              benchmark: null,
              versions: [],
            };
            existing.versions.push({
              runId: run.id,
              version: 0,
              agentVersion: run.agentVersion,
              origin: "evaluation",
              status: run.status,
              createdAt: run.createdAt.toISOString(),
              completedAt: run.completedAt?.toISOString() ?? null,
              totalCases: summary?.totalConversations ?? 0,
              passedCases: summary?.passedConversations ?? 0,
              failedCases: summary?.failedConversations ?? 0,
              passRate: summary?.passRate ?? 0,
              avgScore: summary?.avgScore ?? 0,
              metricScores: mergeMetricScores(
                summary?.turnCategoryAvgScores ?? {},
                summary?.conversationMetricAvgScores ?? {},
              ),
              avgLatencyMs: null,
              // Best-effort only: unlike the single-turn path above, there's
              // no per-conversation id tracking here to check real dataset
              // coverage, so this falls back to trusting run.status (a killed
              // conversation run would still slip through as "complete").
              isComplete: run.status === "completed",
              completedCases: summary?.totalConversations ?? 0,
              datasetSize: summary?.totalConversations ?? 0,
            });
            grouped.set(fingerprint, existing);
          }
        } catch {
          // Keep partial test-run data available without exposing storage or
          // JSON parsing details to the UI.
        }
      }

      const series: TestRunSeries[] = Array.from(grouped.values())
        .map((item) => {
          const versions = [...item.versions]
            .sort(
              (left, right) =>
                new Date(left.createdAt).getTime() -
                new Date(right.createdAt).getTime(),
            )
            .map((version, index) => ({ ...version, version: index + 1 }));
          const latest = versions[versions.length - 1]!;
          return {
            ...item,
            versions: [...versions].reverse(),
            latestVersion: latest.version,
            versionCount: versions.length,
            latest,
          };
        })
        .sort(
          (left, right) =>
            new Date(right.latest.createdAt).getTime() -
            new Date(left.latest.createdAt).getTime(),
        );

      // Summary is always derived from the full, unfiltered series so header
      // badges stay correct regardless of which `type` was requested — only
      // the returned `series` array (the potentially large payload) is
      // narrowed, to keep tab-scoped refetches (e.g. live SSE updates while
      // sitting on one tab) cheaper to transfer and parse.
      const responseSeries =
        type === "all" ? series : series.filter((item) => seriesMatchesType(item, type));

      return c.json({
        projectId,
        series: responseSeries,
        warnings,
        summary: {
          seriesCount: series.length,
          runCount: series.reduce((sum, item) => sum + item.versionCount, 0),
          singleTurnCount: series.filter(
            (item) => item.turnType === "single-turn",
          ).length,
          multiTurnCount: series.filter(
            (item) => item.turnType === "multi-turn",
          ).length,
          benchmarkCount: series.filter(
            (item) => item.sourceType === "benchmark",
          ).length,
        },
      });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  app.get("/runs", async (c) => {
    const datasetId = c.req.query("datasetId");
    const projectId = c.req.query("projectId");
    if (datasetId) {
      await authorizeDataset(c, datasetId as DatasetId);
      const runs = await useCases.listEvaluationRuns.execute({ datasetId });
      return c.json({ runs });
    }
    if (!projectId) {
      return c.json({ error: "projectId is required." }, 400);
    }
    requireProjectAccess(c, projectId);
    const datasets = await useCases.listDatasets.execute(projectId);
    const datasetIds = datasets.map((dataset) => dataset.id);
    const runs = await useCases.listEvaluationRuns.execute({ datasetIds });
    return c.json({ runs });
  });

  app.get("/benchmarks/runs", async (c) => {
    const projectId = c.req.query("projectId");
    const benchmarkId = c.req.query("benchmarkId");
    const datasetName = c.req.query("datasetName");
    if (!projectId) return c.json({ error: "projectId is required." }, 400);
    requireProjectAccess(c, projectId);

    try {
      if (!sql) {
        const localBenchmarkMeta = await listLocalBenchmarkMeta();
        const datasets = await useCases.listDatasets.execute(projectId);
        const datasetIds = datasets.map((dataset) => dataset.id);
        const runs = await useCases.listEvaluationRuns.execute({ datasetIds });
        const benchmarkRuns = await Promise.all(
          runs
            .filter((run) => {
              const meta = localBenchmarkMeta.get(run.id);
              if (!meta) return false;
              if (benchmarkId && meta.benchmarkId !== benchmarkId) return false;
              return true;
            })
            .map(async (run) => {
              const { dataset } = await useCases.getDataset.execute(
                run.datasetId,
              );
              const meta = localBenchmarkMeta.get(run.id) ?? null;
              return {
                id: run.id,
                datasetId: run.datasetId,
                datasetName: dataset.name,
                projectId: dataset.projectId ?? "default",
                agentVersion: run.agentVersion,
                status: run.status,
                createdAt: run.createdAt.toISOString(),
                startedAt: run.startedAt?.toISOString() ?? null,
                completedAt: run.completedAt?.toISOString() ?? null,
                benchmarkMeta: meta,
              };
            }),
        );

        return c.json({
          runs: benchmarkRuns
            .filter((run) => run.projectId === projectId)
            .filter((run) => !datasetName || run.datasetName === datasetName)
            .sort((a, b) => (a.createdAt > b.createdAt ? -1 : 1)),
        });
      }

      const rows = await sql<
        {
          id: string;
          dataset_id: string;
          dataset_name: string;
          project_id: string | null;
          agent_version: string;
          status: string;
          created_at: Date;
          started_at: Date | null;
          completed_at: Date | null;
          benchmark_meta: Record<string, unknown> | null;
        }[]
      >`
        SELECT
          r.id,
          r.dataset_id,
          d.name AS dataset_name,
          COALESCE(d.project_id, 'default') AS project_id,
          r.agent_version,
          r.status,
          r.created_at,
          r.started_at,
          r.completed_at,
          r.benchmark_meta
        FROM eval_runs r
        JOIN eval_datasets d ON d.id = r.dataset_id
        WHERE r.benchmark_meta IS NOT NULL
          AND d.project_id = ${projectId}
          AND (${datasetName ?? null}::text IS NULL OR d.name = ${datasetName ?? null})
          AND (${benchmarkId ?? null}::text IS NULL OR r.benchmark_meta->>'benchmarkId' = ${benchmarkId ?? null})
        ORDER BY r.created_at DESC
      `;

      return c.json({
        runs: rows.map((row) => ({
          id: row.id,
          datasetId: row.dataset_id,
          datasetName: row.dataset_name,
          projectId: row.project_id ?? "default",
          agentVersion: row.agent_version,
          status: row.status,
          createdAt: row.created_at.toISOString(),
          startedAt: row.started_at?.toISOString() ?? null,
          completedAt: row.completed_at?.toISOString() ?? null,
          benchmarkMeta: row.benchmark_meta,
        })),
      });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  app.get("/benchmarks/runs/:runId/detail", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      const run = await getAuthorizedEvaluationRun(c, runId);
      // This view never reads metadata.artifacts.rawResponse/toolCalls or
      // metadata.connectorResponse.results (see the case-building code
      // below) — they're scoring-time-only fields that can run several
      // hundred KB per case for benchmarks against wide/production schemas
      // (e.g. beaver), and pulling them for every case just to compute a
      // pass rate is what made large runs slow to load and time out.
      const results = await useCases.listEvaluationResults.execute(runId, {
        includeRawArtifacts: false,
      });
      // Completeness needs every id in the dataset (to know how big the full
      // dataset is), but the case-building below only ever looks up examples
      // by the ids present in `results` — so only those are fetched in full.
      // Some benchmark datasets (e.g. beaver, against a real production
      // schema) carry tens of KB of embedded schema/context per example;
      // loading all of them regardless of how many the run actually covers
      // is what kept large-but-partial runs slow even after trimming
      // eval_results.metadata.
      const resultExampleIds = results.map((result) => result.exampleId);
      const [datasetExampleIds, examples] = await Promise.all([
        useCases.getDataset.executeIdsOnly(run.datasetId),
        useCases.getDataset.executeForExampleIds(run.datasetId, resultExampleIds),
      ]);
      const exampleById = new Map(examples.map((example) => [example.id, example]));
      const completeness = computeRunCompleteness(datasetExampleIds, resultExampleIds);
      const benchmarkMeta = sql
        ? (
            await sql<{ benchmark_meta: BenchmarkMetaPayload | null }[]>`
              SELECT benchmark_meta
              FROM eval_runs
              WHERE id = ${runId}
              LIMIT 1
            `
          )[0]?.benchmark_meta ?? null
        : await loadLocalBenchmarkMeta(runId);

      if (!benchmarkMeta) {
        return c.json({ error: "Benchmark run not found" }, 404);
      }

      const cases = results.map((result, index) => {
        const metadata = result.metadata ?? {};
        const example = exampleById.get(result.exampleId);
        const artifacts =
          metadata["artifacts"] && typeof metadata["artifacts"] === "object"
            ? (metadata["artifacts"] as Record<string, unknown>)
            : {};
        const connectorResponse =
          metadata["connectorResponse"] &&
          typeof metadata["connectorResponse"] === "object"
            ? (metadata["connectorResponse"] as Record<string, unknown>)
            : {};
        const primary =
          result.metrics.find((metric) => metric.metric === "execution_accuracy") ??
          result.metrics.find(
            (metric) => String(metric.metric) === "bird_final_composite_score",
          ) ??
          result.metrics.find((metric) => metric.metric === "exact_match") ??
          null;
        const score =
          primary?.score ??
          (result.metrics.length > 0
            ? result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
              result.metrics.length
            : 0);
        const question =
          metadata["spiderQuestion"] ??
          metadata["birdQuestion"] ??
          metadata["wikiSqlQuestion"] ??
          metadata["spider2LiteQuestion"] ??
          metadata["question"] ??
          (example?.input || null) ??
          `Case ${index + 1}`;
        const goldenSql =
          metadata["spiderGoldenSql"] ??
          metadata["birdGoldenSql"] ??
          metadata["birdGroundTruthSql"] ??
          metadata["wikiSqlGoldenSql"] ??
          metadata["spider2LiteGoldenSql"] ??
          (example?.goldenOutput || null) ??
          "";
        const predictedSql =
          (typeof artifacts["sql"] === "string" ? artifacts["sql"] : null) ??
          (typeof metadata["predictedSql"] === "string"
            ? metadata["predictedSql"]
            : "");
        const durationMs =
          typeof metadata["durationMs"] === "number"
            ? metadata["durationMs"]
            : null;

        return {
          id: result.id,
          exampleId: result.exampleId,
          caseId:
            typeof metadata["caseId"] === "string"
              ? metadata["caseId"]
              : result.exampleId,
          index: index + 1,
          question: String(question),
          predictedSql,
          goldenSql: String(goldenSql),
          finalAnswer:
            typeof artifacts["finalAnswer"] === "string"
              ? artifacts["finalAnswer"]
              : result.agentOutput,
          passed: primary ? primary.passed : score >= PASS_THRESHOLD,
          score,
          latencyMs: durationMs,
          difficulty:
            typeof metadata["benchmarkDifficulty"] === "string"
              ? metadata["benchmarkDifficulty"]
              : typeof metadata["difficulty"] === "string"
                ? metadata["difficulty"]
                : inferSqlDifficulty(String(goldenSql)),
          domain:
            typeof metadata["domain"] === "string"
              ? metadata["domain"]
              : String(
                  metadata["spiderDbId"] ??
                    metadata["birdDbId"] ??
                    metadata["beaverDbId"] ??
                    metadata["wikiSqlTableId"] ??
                    metadata["benchmarkTask"] ??
                    "General",
                ),
          connector:
            typeof connectorResponse["connectorName"] === "string"
              ? connectorResponse["connectorName"]
              : typeof connectorResponse["model"] === "string"
                ? connectorResponse["model"]
                : "Default connector",
          model:
            typeof connectorResponse["model"] === "string"
              ? connectorResponse["model"]
              : run.agentVersion,
          metrics: result.metrics.map((metric) => ({
            name: metric.metric,
            category: metric.category,
            score: metric.score,
            passed: metric.passed,
            detail: metric.detail ?? null,
            details: metric.details ?? null,
          })),
        };
      });

      const metricBuckets = new Map<
        string,
        { category: string; total: number; passed: number; count: number }
      >();
      for (const item of cases) {
        for (const metric of item.metrics) {
          const bucket = metricBuckets.get(metric.name) ?? {
            category: metric.category,
            total: 0,
            passed: 0,
            count: 0,
          };
          bucket.total += metric.score;
          bucket.passed += metric.passed ? 1 : 0;
          bucket.count += 1;
          metricBuckets.set(metric.name, bucket);
        }
      }

      const groupBreakdown = (key: "difficulty" | "domain") =>
        Array.from(
          cases.reduce((groups, item) => {
            const label = item[key];
            const current = groups.get(label) ?? { total: 0, passed: 0 };
            current.total += 1;
            current.passed += item.passed ? 1 : 0;
            groups.set(label, current);
            return groups;
          }, new Map<string, { total: number; passed: number }>()),
        )
          .map(([label, values]) => ({
            label,
            total: values.total,
            passed: values.passed,
            passRate: values.total > 0 ? values.passed / values.total : 0,
          }))
          .sort((left, right) => right.total - left.total);

      const passed = cases.filter((item) => item.passed).length;
      const latencyValues = cases
        .map((item) => item.latencyMs)
        .filter((value): value is number => typeof value === "number");

      // Score evolution needs every case in run order, not just the page
      // being returned below, so it's derived here off the full `cases`
      // array and shipped as a plain number array — cheap even for a huge
      // run — rather than the UI trying to derive it from one page of cases.
      const scoreEvolution = [...cases]
        .sort((a, b) => a.index - b.index)
        .map((item) => item.score);

      // The difficulty filter's option list needs every difficulty seen in
      // the run, not just whichever ones happen to land on the current page.
      const difficultyOptions = Array.from(
        new Set(cases.map((item) => item.difficulty)),
      );

      // Cases are filtered and paginated here, server-side: a "big"
      // benchmark run can have thousands of cases, each carrying full
      // per-metric execution samples, and shipping every case on every load
      // is what was making large runs fail to load in the first place.
      const resultFilterParam = c.req.query("result");
      const difficultyFilterParam = c.req.query("difficulty");
      const searchParam = c.req.query("search")?.trim().toLowerCase() ?? "";
      const filteredCases = cases.filter((item) => {
        if (resultFilterParam === "pass" && !item.passed) return false;
        if (resultFilterParam === "fail" && item.passed) return false;
        if (
          difficultyFilterParam &&
          difficultyFilterParam !== "all" &&
          item.difficulty !== difficultyFilterParam
        ) {
          return false;
        }
        return (
          !searchParam ||
          item.question.toLowerCase().includes(searchParam) ||
          item.predictedSql.toLowerCase().includes(searchParam) ||
          item.goldenSql.toLowerCase().includes(searchParam)
        );
      });

      const pageSizeParam = Number(c.req.query("pageSize"));
      const pageSize =
        Number.isFinite(pageSizeParam) && pageSizeParam > 0
          ? Math.min(Math.trunc(pageSizeParam), 200)
          : 25;
      const totalFilteredCases = filteredCases.length;
      const totalPages = Math.max(1, Math.ceil(totalFilteredCases / pageSize));
      const pageParam = Number(c.req.query("page"));
      const page =
        Number.isFinite(pageParam) && pageParam > 0
          ? Math.min(Math.trunc(pageParam), totalPages)
          : 1;
      const pagedCases = filteredCases.slice(
        (page - 1) * pageSize,
        page * pageSize,
      );

      return c.json({
        run: {
          id: run.id,
          benchmarkId: benchmarkMeta.benchmarkId,
          title: benchmarkMeta.title ?? benchmarkMeta.benchmarkId,
          version: benchmarkMeta.benchmarkVersion ?? null,
          agentVersion: run.agentVersion,
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          completedAt: run.completedAt?.toISOString() ?? null,
          connector: cases.find((item) => item.connector)?.connector ?? null,
          model: cases.find((item) => item.model)?.model ?? run.agentVersion,
          rerunnable: canRerunEvaluationRun(run),
          isComplete: completeness.isComplete,
          completedCases: completeness.completedCases,
          datasetSize: completeness.totalCases,
        },
        summary: {
          totalCases: cases.length,
          passedCases: passed,
          failedCases: cases.length - passed,
          passRate: cases.length > 0 ? passed / cases.length : 0,
          avgLatencyMs:
            latencyValues.length > 0
              ? latencyValues.reduce((sum, value) => sum + value, 0) /
                latencyValues.length
              : null,
        },
        metrics: Array.from(metricBuckets.entries())
          .map(([name, bucket]) => ({
            name,
            category: bucket.category,
            avgScore: bucket.count > 0 ? bucket.total / bucket.count : 0,
            passRate: bucket.count > 0 ? bucket.passed / bucket.count : 0,
            count: bucket.count,
          }))
          .sort((left, right) => right.avgScore - left.avgScore),
        difficulty: groupBreakdown("difficulty"),
        domains: groupBreakdown("domain"),
        difficultyOptions,
        scoreEvolution,
        casesPagination: {
          page,
          pageSize,
          total: totalFilteredCases,
          totalPages,
        },
        cases: pagedCases,
      });
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  // Per-case detail for a single-turn (dataset) run — input/groundTruth (from the
  // dataset example) joined against agentOutput/metrics (from the result), plus a
  // per-metric summary. Mirrors GET /benchmarks/runs/:runId/detail's shape, but
  // generic instead of SQL-specific: no domain/difficulty breakdown, no SQL fields.
  app.get("/runs/:runId/detail", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      const run = await getAuthorizedEvaluationRun(c, runId);

      // Benchmark runs have their own richer, SQL-aware detail endpoint.
      const benchmarkMeta = sql
        ? (
            await sql<{ benchmark_meta: BenchmarkMetaPayload | null }[]>`
              SELECT benchmark_meta
              FROM eval_runs
              WHERE id = ${runId}
              LIMIT 1
            `
          )[0]?.benchmark_meta ?? null
        : await loadLocalBenchmarkMeta(runId);
      if (benchmarkMeta) {
        return c.json(
          {
            error:
              "This is a benchmark run — see GET /benchmarks/runs/:runId/detail instead.",
          },
          404,
        );
      }

      // Display-only: cases here only read agentOutput/metrics/durationMs
      // (see the mapping below), never metadata.artifacts.* or
      // connectorResponse — safe to drop those, same as the benchmark
      // detail endpoint below.
      const results = await useCases.listEvaluationResults.execute(runId, {
        includeRawArtifacts: false,
      });
      const { dataset, examples } = await useCases.getDataset.execute(run.datasetId);
      const exampleById = new Map(examples.map((example) => [example.id, example]));
      const completeness = computeRunCompleteness(
        examples.map((example) => example.id),
        results.map((result) => result.exampleId),
      );

      const cases = results.map((result, index) => {
        const example = exampleById.get(result.exampleId);
        const metadata = result.metadata ?? {};
        const durationMs =
          typeof metadata["durationMs"] === "number" ? metadata["durationMs"] : null;
        // Same primary-metric convention as the /test-runs listing and the
        // benchmark detail endpoint: prefer a recognized top-line metric, fall
        // back to the case's average metric score vs PASS_THRESHOLD for runs
        // scored with custom/judge metrics.
        const primary =
          result.metrics.find((metric) => metric.metric === "execution_accuracy") ??
          result.metrics.find(
            (metric) => String(metric.metric) === "bird_final_composite_score",
          ) ??
          result.metrics.find((metric) => metric.metric === "exact_match") ??
          null;
        const score =
          primary?.score ??
          (result.metrics.length > 0
            ? result.metrics.reduce((sum, metric) => sum + metric.score, 0) /
              result.metrics.length
            : 0);
        const passed = primary ? primary.passed : result.metrics.length > 0 && score >= PASS_THRESHOLD;

        return {
          id: result.id,
          exampleId: result.exampleId,
          index: index + 1,
          input: example?.input ?? "",
          groundTruth: example?.goldenOutput ?? "",
          agentOutput: result.agentOutput,
          passed,
          score,
          latencyMs: durationMs,
          metrics: result.metrics.map((metric) => ({
            name: metric.metric,
            category: metric.category,
            score: metric.score,
            passed: metric.passed,
            detail: metric.detail ?? null,
            details: metric.details ?? null,
          })),
        };
      });

      const metricBuckets = new Map<
        string,
        { category: string; total: number; passed: number; count: number }
      >();
      for (const item of cases) {
        for (const metric of item.metrics) {
          const bucket = metricBuckets.get(metric.name) ?? {
            category: metric.category,
            total: 0,
            passed: 0,
            count: 0,
          };
          bucket.total += metric.score;
          bucket.passed += metric.passed ? 1 : 0;
          bucket.count += 1;
          metricBuckets.set(metric.name, bucket);
        }
      }

      const passed = cases.filter((item) => item.passed).length;
      const latencyValues = cases
        .map((item) => item.latencyMs)
        .filter((value): value is number => typeof value === "number");

      return c.json({
        run: {
          id: run.id,
          datasetId: run.datasetId,
          datasetName: dataset.name,
          agentVersion: run.agentVersion,
          status: run.status,
          createdAt: run.createdAt.toISOString(),
          completedAt: run.completedAt?.toISOString() ?? null,
          rerunnable: canRerunEvaluationRun(run),
          isComplete: completeness.isComplete,
          completedCases: completeness.completedCases,
          datasetSize: completeness.totalCases,
        },
        summary: {
          totalCases: cases.length,
          passedCases: passed,
          failedCases: cases.length - passed,
          passRate: cases.length > 0 ? passed / cases.length : 0,
          avgScore:
            cases.length > 0
              ? cases.reduce((sum, item) => sum + item.score, 0) / cases.length
              : 0,
          avgLatencyMs:
            latencyValues.length > 0
              ? latencyValues.reduce((sum, value) => sum + value, 0) /
                latencyValues.length
              : null,
        },
        metrics: Array.from(metricBuckets.entries())
          .map(([name, bucket]) => ({
            name,
            category: bucket.category,
            avgScore: bucket.count > 0 ? bucket.total / bucket.count : 0,
            passRate: bucket.count > 0 ? bucket.passed / bucket.count : 0,
            count: bucket.count,
          }))
          .sort((left, right) => right.avgScore - left.avgScore),
        cases,
      });
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError) {
        return c.json({ error: err.message }, 404);
      }
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  app.post(
    "/benchmarks/runs",
    zValidator("json", startBenchmarkRunSchema),
    async (c) => {
      const body = c.req.valid("json");
      try {
        await authorizeDataset(c, body.datasetId as DatasetId);
        const run = await useCases.startEvaluationRun.execute({
          datasetId: body.datasetId as DatasetId,
          agentVersion: body.agentVersion,
          agentUrl: body.agentUrl,
          metrics: body.metrics,
          ...(body.profileId ? { profileId: body.profileId } : {}),
          ...(body.metricPacks ? { metricPacks: body.metricPacks } : {}),
          benchmarkId: body.benchmarkMeta.benchmarkId,
          ...(body.sourceCommand ? { sourceCommand: body.sourceCommand } : {}),
        });
        await persistBenchmarkMeta({
          runId: run.id,
          benchmarkMeta: body.benchmarkMeta,
          sql,
        });
        return c.json(run, 201);
      } catch (err) {
        if (err instanceof DatasetNotFoundError)
          return c.json({ error: err.message }, 404);
        if (err instanceof DatasetQualityGateError)
          return c.json({ error: err.message, report: err.report }, 422);
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  app.get("/runs/summaries", async (c) => {
    const datasetId = c.req.query("datasetId");
    const projectId = c.req.query("projectId");
    const limit = parseNumber(c.req.query("limit")) ?? 6;
    if (datasetId) {
      await authorizeDataset(c, datasetId as DatasetId);
    } else if (projectId) {
      requireProjectAccess(c, projectId);
    } else {
      return c.json({ error: "projectId or datasetId is required." }, 400);
    }
    const summaries = await useCases.listEvaluationRunSummaries.execute({
      datasetId,
      projectId,
      limit,
    });
    return c.json({ summaries });
  });

  app.post("/runs/preflight", zValidator("json", startRunSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      await authorizeDataset(c, body.datasetId as DatasetId);
      const report = await useCases.assessDatasetQuality.execute({
        datasetId: body.datasetId as DatasetId,
        metrics: body.metrics,
        ...(body.profileId ? { profileId: body.profileId } : {}),
        ...(body.metricPacks ? { metricPacks: body.metricPacks } : {}),
      });
      return c.json(report);
    } catch (err) {
      if (err instanceof DatasetNotFoundError)
        return c.json({ error: err.message }, 404);
      if (err instanceof DatasetQualityGateError)
        return c.json({ error: err.message, report: err.report }, 422);
      return c.json(
        { error: err instanceof Error ? err.message : "Internal error" },
        500,
      );
    }
  });

  app.post("/runs", zValidator("json", startRunSchema), async (c) => {
    const body = c.req.valid("json");
    try {
      await authorizeDataset(c, body.datasetId as DatasetId);
      const run = await useCases.startEvaluationRun.execute({
        datasetId: body.datasetId as DatasetId,
        agentVersion: body.agentVersion,
        agentUrl: body.agentUrl,
        metrics: body.metrics,
        ...(body.profileId ? { profileId: body.profileId } : {}),
        ...(body.metricPacks ? { metricPacks: body.metricPacks } : {}),
        ...(body.sourceCommand ? { sourceCommand: body.sourceCommand } : {}),
      });
      return c.json(run, 201);
    } catch (err) {
      if (err instanceof DatasetNotFoundError)
        return c.json({ error: err.message }, 404);
      if (err instanceof DatasetQualityGateError)
        return c.json({ error: err.message, report: err.report }, 422);
      throw err;
    }
  });

  // One entry point for "rerun these cases" regardless of how the run
  // originally produced its outputs: runs with a stored sourceCommand
  // (client-executed benchmarks like BirdBenchmark) replay that command
  // scoped to the given ids; runs with a real callable agentUrl (not
  // inline://, not local:workflow — see inferTestRunOrigin above) reuse the
  // EVAL_RUN_EXECUTE path with an exampleIds filter. A run with neither
  // (e.g. an inline evalSuite run that didn't opt into sourceCommand) has no
  // way to be replayed, so this returns 422 instead of guessing.
  app.post(
    "/runs/:runId/rerun-cases",
    zValidator("json", rerunCasesSchema),
    async (c) => {
      const runId = c.req.param("runId") as EvaluationRunId;
      const body = c.req.valid("json");
      try {
        const run = await getAuthorizedEvaluationRun(c, runId);
        if (!canRerunEvaluationRun(run)) {
          return c.json(
            {
              error:
                "This run can't be rerun — it has no stored command to replay " +
                "and no callable agentUrl.",
            },
            422,
          );
        }
        const jobId = run.sourceCommand
          ? await enqueueJob({
              name: JOB_NAMES.EVAL_RUN_RERUN_CASES,
              payload: { runId, exampleIds: body.exampleIds },
            })
          : await enqueueJob({
              name: JOB_NAMES.EVAL_RUN_EXECUTE,
              payload: { runId, exampleIds: body.exampleIds },
            });
        return c.json({ jobId, status: "queued", runId }, 202);
      } catch (err) {
        if (err instanceof EvaluationRunNotFoundError)
          return c.json({ error: err.message }, 404);
        if (err instanceof EvaluationPreflightFailedError)
          return c.json({ error: err.message }, 422);
        throw err;
      }
    },
  );

  app.post("/runs/:runId/execute", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      await getAuthorizedEvaluationRun(c, runId);
      // Body is optional — existing callers that POST with no body (a full
      // dataset execution) must keep working unchanged, so parse leniently
      // rather than requiring a schema-validated JSON payload.
      const exampleIds = await parseOptionalExampleIds(c);
      const jobId = await enqueueJob({
        name: JOB_NAMES.EVAL_RUN_EXECUTE,
        payload: { runId, ...(exampleIds ? { exampleIds } : {}) },
      });
      return c.json({ jobId, status: "queued", runId }, 202);
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError)
        return c.json({ error: err.message }, 404);
      if (err instanceof EvaluationPreflightFailedError)
        return c.json({ error: err.message }, 422);
      throw err;
    }
  });

  // Marks a run as stopped when its execution was interrupted externally
  // (e.g. a client-executed benchmark script killed with Ctrl+C) — the
  // backend has no way to detect that on its own, since nothing calls
  // updateRunStatus afterward, so the run would otherwise show "running"
  // forever. Only valid from "pending"/"running"; already-terminal runs
  // return 409 instead of silently no-oping.
  app.post("/runs/:runId/stop", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      await getAuthorizedEvaluationRun(c, runId);
      const run = await useCases.getEvaluationRun.stop(runId);
      return c.json({ run });
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError)
        return c.json({ error: err.message }, 404);
      if (err instanceof EvaluationRunNotStoppableError)
        return c.json({ error: err.message }, 409);
      throw err;
    }
  });

  // ── Inline execution (evalSuite SDK runner) ───────────────────────────────
  // Accepts pre-computed outputs from evalSuite: scores built-in metrics server-side,
  // merges client-side custom metric scores, persists results, marks run completed.

  const executeInlineSchema = z.object({
    outputs: z
      .array(
        z.object({
          exampleId: z.string().min(1),
          generatedOutput: z.string().optional(),
          agentOutput: z.string().optional(),
          actualTools: z.array(expectedToolSchema).optional(),
          metadata: z.record(z.string(), z.unknown()).optional(),
          durationMs: z.number().nonnegative().optional(),
          tokenUsage: z
            .object({
              inputTokens: z.number().nonnegative(),
              outputTokens: z.number().nonnegative(),
              totalTokens: z.number().nonnegative(),
              costInCredits: z.number().nonnegative().optional(),
            })
            .optional(),
          costUsd: z.number().nonnegative().optional(),
          sqlExecutionTimeMs: z.number().nonnegative().optional(),
          customMetrics: z
            .array(
              z.object({
                name: z.string().min(1),
                score: z.number().min(0).max(1),
                passed: z.boolean(),
                detail: z.string().optional(),
              }),
            )
            .optional()
            .default([]),
          trace: evalTraceEvidenceSchema.optional(),
          session: evalSessionEvidenceSchema.optional(),
        }),
      )
      .min(1),
  });

  app.post(
    "/runs/:runId/execute-inline",
    zValidator("json", executeInlineSchema),
    async (c) => {
      const runId = c.req.param("runId") as EvaluationRunId;
      const body = c.req.valid("json");
      try {
        await getAuthorizedEvaluationRun(c, runId);
        const result = await useCases.executeEvaluationInline.execute({
          runId,
          outputs: body.outputs.map((output) => ({
            exampleId: output.exampleId,
            generatedOutput: output.generatedOutput ?? output.agentOutput ?? "",
            metadata: output.metadata,
            durationMs: output.durationMs,
            tokenUsage: output.tokenUsage,
            costUsd: output.costUsd,
            sqlExecutionTimeMs: output.sqlExecutionTimeMs,
            actualTools: output.actualTools,
            customMetrics: output.customMetrics,
            trace: output.trace,
            session: output.session,
          })),
        });
        return c.json(result);
      } catch (err) {
        if (err instanceof EvaluationRunNotFoundError)
          return c.json({ error: err.message }, 404);
        return c.json(
          { error: err instanceof Error ? err.message : "Internal error" },
          500,
        );
      }
    },
  );

  // ── Version comparison ────────────────────────────────────────────────────

  app.get("/runs/compare", async (c) => {
    const datasetName = c.req.query("datasetName");
    const versionA = c.req.query("versionA");
    const versionB = c.req.query("versionB");
    const runIdA = c.req.query("runIdA");
    const runIdB = c.req.query("runIdB");
    try {
      // Two ways to pick the pair to compare: by agentVersion (only useful
      // when a dataset has ≥2 distinct agent versions — most don't, every
      // run comes from the same static connector), or directly by run id
      // (works for comparing any two re-runs of the same agent). See
      // CompareVersionsUseCase.resolveByRunIds.
      if (runIdA && runIdB) {
        await getAuthorizedEvaluationRun(c, runIdA as EvaluationRunId);
        await getAuthorizedEvaluationRun(c, runIdB as EvaluationRunId);
        const result = await useCases.compareVersions.execute({
          runIdA: runIdA as EvaluationRunId,
          runIdB: runIdB as EvaluationRunId,
        });
        return c.json(result);
      }
      if (!datasetName || !versionA || !versionB) {
        return c.json(
          {
            error:
              "Either runIdA and runIdB, or datasetName, versionA, and versionB query params are required",
          },
          400,
        );
      }
      const result = await useCases.compareVersions.execute({
        datasetName,
        versionA,
        versionB,
      });
      return c.json(result);
    } catch (err) {
      if (err instanceof DatasetNotFoundError)
        return c.json({ error: err.message }, 404);
      if (err instanceof EvaluationRunNotFoundError)
        return c.json({ error: err.message }, 404);
      return c.json(
        { error: err instanceof Error ? err.message : "Internal error" },
        500,
      );
    }
  });

  app.get("/runs/:runId", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      const run = await getAuthorizedEvaluationRun(c, runId);
      return c.json(run);
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError)
        return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  app.patch(
    "/runs/:runId/benchmark-meta",
    zValidator("json", patchBenchmarkMetaSchema),
    async (c) => {
      const runId = c.req.param("runId") as EvaluationRunId;
      const body = c.req.valid("json");
      try {
        await getAuthorizedEvaluationRun(c, runId);
        if (!sql) {
          await persistBenchmarkMeta({
            runId,
            benchmarkMeta: body.benchmark_meta,
            sql,
          });
          return c.json({ ok: true });
        }

        const rows = await sql<{ id: string }[]>`
          SELECT id
          FROM eval_runs
          WHERE id = ${runId}
          LIMIT 1
        `;

        if (!rows.length) {
          return c.json({ error: "Evaluation run not found" }, 404);
        }

        await persistBenchmarkMeta({
          runId,
          benchmarkMeta: body.benchmark_meta,
          sql,
        });

        return c.json({ ok: true });
      } catch (err) {
        const mapped = toHttpError(err);
        return c.json({ error: mapped.error }, mapped.status);
      }
    },
  );

  app.get("/runs/:runId/benchmark-meta", async (c) => {
      const runId = c.req.param("runId") as EvaluationRunId;
      try {
        await getAuthorizedEvaluationRun(c, runId);
        if (!sql) {
          return c.json({
          benchmarkMeta: await loadLocalBenchmarkMeta(runId),
        });
      }

      const rows = await sql<
        { benchmark_meta: Record<string, unknown> | null }[]
      >`
        SELECT benchmark_meta
        FROM eval_runs
        WHERE id = ${runId}
        LIMIT 1
      `;

      if (!rows.length) {
        return c.json({ error: "Evaluation run not found" }, 404);
      }

      return c.json({ benchmarkMeta: rows[0]?.benchmark_meta ?? null });
    } catch (err) {
      const mapped = toHttpError(err);
      return c.json({ error: mapped.error }, mapped.status);
    }
  });

  // ── Results ───────────────────────────────────────────────────────────────

  app.get("/runs/:runId/results", async (c) => {
    const runId = c.req.param("runId") as EvaluationRunId;
    try {
      await getAuthorizedEvaluationRun(c, runId);
      const results = await useCases.listEvaluationResults.execute(runId);
      return c.json({ results });
    } catch (err) {
      if (err instanceof EvaluationRunNotFoundError)
        return c.json({ error: err.message }, 404);
      throw err;
    }
  });

  return app;
}
