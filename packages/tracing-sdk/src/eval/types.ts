// ─── Built-in metric name unions ─────────────────────────────────────────────

export type SqlMetricName =
  | "sql_exact_match"
  | "sql_normalized_match"
  | "sql_syntax_valid"
  | "sql_execution_valid"
  | "execution_accuracy"
  | "table_retrieval_f1"
  | "column_mapping_f1"
  | "join_key_f1"
  | "predicate_f1"
  | "query_decomposition_score";

export type ChartMetricName =
  | "chart_svg_valid"
  | "chart_type_match"
  | "chart_svg_similarity"
  | "chart_data_present";

export type ToolMetricName =
  | "tool_called"
  | "tool_args_exact"
  | "tool_args_similarity"
  | "tool_sequence_correct";

export type OverallMetricName =
  | "exact_match"
  | "string_similarity"
  | "pass_fail"
  | "json_exact_match"
  | "contains_match";

export type SpanMetricName =
  | "faithfulness"
  | "relevance"
  | "instruction_adherence"
  | "tool_selection_accuracy"
  | "argument_correctness"
  | "reasoning_quality"
  | "context_precision"
  | "context_recall"
  | "execution_success_rate"
  | "exception_rate"
  | "runtime_ms"
  | "latency_ms"
  | "retry_count";

export type TraceMetricName =
  | "exact_match"
  | "soft_f1"
  | "recovery_success"
  | "cost_per_trace"
  | "time_to_final_answer_ms"
  | "failure_mode"
  | "tool_efficiency"
  | "agentic_planning_quality"
  | "goal_completion"
  | "trajectory_quality"
  | "answer_correctness"
  | "final_answer_faithfulness";

export type SessionMetricName =
  | "task_completion_rate"
  | "session_satisfaction_proxy"
  | "cost_per_success"
  | "session_success"
  | "consistency"
  | "context_retention"
  | "user_correction_recovery";

export type BuiltInMetricsConfig = {
  sql?: SqlMetricName[];
  chart?: ChartMetricName[];
  tool?: ToolMetricName[];
  overall?: OverallMetricName[];
  span?: SpanMetricName[];
  trace?: TraceMetricName[];
  session?: SessionMetricName[];
};

// ─── Shared eval data primitives ─────────────────────────────────────────────

export type FreeformMetadata = Record<string, unknown>;

export type EvalContext = string | FreeformMetadata;

export type EvalHelpers = FreeformMetadata;

export type ExpectedToolCall =
  | string
  | {
      name: string;
      arguments?: unknown;
      required?: boolean;
    };

export type EvalMetricLevel = "span" | "trace" | "session";
export type EvalMetricComponent = "llm" | "code" | "system";
export type EvalMetricKind = "score" | "measurement" | "classification";
export type EvalMetricUnit = "ms" | "usd" | "count" | "ratio" | "label";

export type EvalSpanEvidence = {
  spanId?: string;
  parentSpanId?: string;
  name: string;
  component: EvalMetricComponent;
  input?: string;
  output?: string;
  expectedOutput?: string;
  toolName?: string;
  toolArguments?: unknown;
  expectedToolName?: string;
  expectedToolArguments?: unknown;
  startedAt?: string;
  endedAt?: string;
  latencyMs?: number;
  runtimeMs?: number;
  retryCount?: number;
  error?: string;
  metadata?: FreeformMetadata;
};

export type EvalTraceEvidence = {
  traceId?: string;
  spans?: EvalSpanEvidence[];
  totalLatencyMs?: number;
  costUsd?: number;
  finalOutput?: string;
  expectedOutput?: string;
  failureMode?: string;
  metadata?: FreeformMetadata;
};

export type EvalSessionEvidence = {
  sessionId?: string;
  traces?: EvalTraceEvidence[];
  turnCount?: number;
  totalCostUsd?: number;
  userCorrections?: number;
  completed?: boolean;
  metadata?: FreeformMetadata;
};

export type EvalEvidenceResolver<T> =
  | T
  | ((
      generatedOutput: string,
      input: string,
    ) => T | undefined | Promise<T | undefined>);

// ─── Dataset schema ─────────────────────────────────────────────────────────

export type DatasetSourceType = "manual" | "synthetic" | "benchmark";

export type DatasetVersion = {
  id: string;
  datasetId: string;
  version: number;
  label?: string;
  rowCount: number;
  metadata: FreeformMetadata;
  createdAt: string;
  createdBy?: string;
};

export type SingleTurnDatasetRow = {
  id?: string;
  datasetId?: string;
  versionId?: string;
  input: string;
  output?: unknown;
  groundTruth?: string;
  metadata?: FreeformMetadata;
  createdAt?: string;
};

export type ConversationDatasetRow = {
  id?: string;
  datasetId?: string;
  versionId?: string;
  turns: ConversationTurnSpec[];
  metadata?: FreeformMetadata;
  createdAt?: string;
};

export type CreateDatasetParams = {
  name: string;
  projectId?: string;
  description?: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: FreeformMetadata;
  rows?: SingleTurnDatasetRow[];
  versionLabel?: string;
  versionMetadata?: FreeformMetadata;
};

export type GetDatasetParams =
  | { id: string; name?: never; projectId?: string }
  | { name: string; id?: never; projectId?: string };

export type GetDatasetContentParams = {
  datasetId: string;
  version?: number;
  versionId?: string;
  versionLabel?: string;
};

export type AddRowsToDatasetParams = {
  datasetId: string;
  rows: SingleTurnDatasetRow[];
  versionLabel?: string;
  versionMetadata?: FreeformMetadata;
};

// ─── Benchmark run metadata ──────────────────────────────────────────────────

export type BenchmarkRunMeta = {
  benchmarkId: string;
  benchmarkVersion?: string;
  title?: string;
  variant?: string;
  config?: FreeformMetadata;
  filters?: FreeformMetadata;
  assetSnapshot?: FreeformMetadata;
  summary?: FreeformMetadata;
  exampleCount?: number;
} & FreeformMetadata;

export type EvalConnector = {
  id: string;
  projectId: string;
  name: string;
  type: "http";
  config: {
    url: string;
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    headers: Record<string, string>;
    payloadTemplate: unknown;
    responsePath: string | null;
    timeoutMs: number;
    retries: number;
  };
  createdAt: string | Date;
  updatedAt: string | Date;
};

// ─── Custom metric ────────────────────────────────────────────────────────────

export type CustomMetric = {
  /** Unique name stored alongside built-in metrics. */
  name: string;
  /**
   * Pure scoring function evaluated client-side.
   * Return a value in [0, 1].  Score >= 0.8 counts as passed.
   */
  fn: (
    generatedOutput: string,
    groundTruth: string,
  ) =>
    | number
    | { score: number; detail?: string }
    | Promise<number | { score: number; detail?: string }>;
};

// ─── Eval case ────────────────────────────────────────────────────────────────

export type EvalCase = {
  /**
   * Stable identifier for this case.
   * Used to deduplicate examples across runs — the same dataset example is
   * reused if the id already exists.
   */
  id: string;

  /** The input fed to the agent (prompt, query, message, …). */
  input: string;

  /** The expected / reference output scored against generated output. */
  groundTruth: string;

  /** Optional case-level context used by the evaluator/runner. */
  context?: EvalContext;

  /** Optional helper payload used by runner integration (datasource, fixtures, etc.). */
  helpers?: EvalHelpers;

  /** Optional expected tool calls used by tool metrics. */
  expectedTools?: ExpectedToolCall[];

  /** Optional metadata persisted with the dataset example. */
  metadata?: FreeformMetadata;

  /**
   * Your agent function.  Receives the input and must return the agent output
   * as a string.  Called directly — no HTTP needed.
   */
  agent: (input: string) => Promise<string>;

  /** Optional custom metrics evaluated client-side before posting to the backend. */
  customMetrics?: CustomMetric[];

  /** Optional execution evidence used by span/trace/session metric families. */
  trace?: EvalEvidenceResolver<EvalTraceEvidence>;
  session?: EvalEvidenceResolver<EvalSessionEvidence>;
};

// ─── evalSuite options ────────────────────────────────────────────────────────

export type EvalSuiteOptions = {
  /**
   * Base URL of the qwery-eval backend.
   * Defaults to 'http://localhost:4097'.
   */
  baseUrl?: string;

  /**
   * Human-readable dataset name.
   * If a dataset with this name already exists it is reused;
   * new examples are appended for case ids not yet present.
   */
  datasetName: string;
  /** Optional project id to scope datasets and run summaries. */
  projectId?: string;
  /** Optional datasource id stored in example metadata for quality diagnostics. */
  datasourceId?: string;
  /** Max number of cases to execute concurrently (defaults to env or 2). */
  caseConcurrency?: number;

  /** Free-form version tag for the agent under evaluation. */
  agentVersion?: string;

  /** Optional benchmark metadata stored on the run at creation time. */
  benchmarkMeta?: BenchmarkRunMeta;

  /** Built-in metric categories to score on the backend. */
  metrics?: BuiltInMetricsConfig;

  /** The evaluation cases. */
  cases: EvalCase[];

  /**
   * The shell command that runs this exact evalSuite() call (e.g.
   * `bun run scripts/run-bird.ts`), recorded on the run so the backend can
   * later replay it scoped to specific case ids via
   * `POST /runs/:runId/rerun-cases`. Omit if this run shouldn't be
   * rerunnable from the UI (e.g. one-off local experimentation).
   */
  sourceCommand?: {
    command: string;
    workingDirectory?: string;
    timeoutMs?: number;
  };
};

// ─── Results ─────────────────────────────────────────────────────────────────

export type MetricScore = {
  name: string;
  category: string;
  score: number;
  passed: boolean;
  detail?: string;
  level?: EvalMetricLevel;
  component?: EvalMetricComponent;
  kind?: EvalMetricKind;
  value?: number | string | boolean;
  unit?: EvalMetricUnit;
  labels?: Record<string, string>;
};

export type EvalTokenUsage = {
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  costInCredits?: number;
};

export type EvalSqlExecutionSummary = {
  totalMs: number;
  averageMs: number;
  casesWithSqlTiming: number;
};

export type EvalCaseResult = {
  id: string;
  input: string;

  /** The model/agent output generated for this case. */
  generatedOutput: string;
  rawOutput?: string;

  extractedOutput?: string;

  /** Ground truth used for scoring. */
  groundTruth: string;

  /** Optional tool calls captured during run execution. */
  actualTools?: ExpectedToolCall[];

  metrics: MetricScore[];
  score: number;
  passed: boolean;
  durationMs?: number;
  tokenUsage?: EvalTokenUsage;
  sqlExecutionTimeMs?: number;
  error?: string;
};

export type EvalSuiteResult = {
  datasetId: string;
  runId: string;
  results: EvalCaseResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    avgScore: number;
    tokenUsage?: EvalTokenUsage;
    sqlExecution?: EvalSqlExecutionSummary;
  };
};

export type EvalSuiteMetricPack = "sql" | "agent" | (string & {});
export type EvalSuiteProfile = "default" | "comprehensive" | (string & {});
export type EvalSuiteMetricId =
  | SqlMetricName
  | OverallMetricName
  | SpanMetricName
  | TraceMetricName
  | ToolMetricName
  | ChartMetricName
  | SessionMetricName
  | (string & {});

export type EvalSuiteAgentConfig = {
  connector: string;
  version?: string;
  overrides?: {
    url?: string;
    method?: EvalConnector["config"]["method"];
    headers?: Record<string, string>;
    payloadTemplate?: unknown;
    responsePath?: string | null;
    timeoutMs?: number;
    retries?: number;
  };
};

export type EvalSuiteBenchmarkOptions = {
  split?: string;
  limit?: number;
  datasetName?: string;
  datasourceRoot?: string;
  [key: string]: unknown;
};

export type EvalDatasetLike = {
  id?: string;
  input: string;
  groundTruth?: string;
  goldenOutput?: string;
  output?: unknown;
  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;
};

export type EvalSuiteRunDataset =
  | EvalDatasetLike
  | EvalDatasetLike[]
  | {
      name?: string;
      rows?: EvalDatasetLike[];
      dataset?: { name?: string; rows?: EvalDatasetLike[] };
    };

export type EvalSuiteRunConfig = {
  baseUrl?: string;
  projectId?: string;
  dataset?: EvalSuiteRunDataset;
  agent: EvalSuiteAgentConfig;
  benchmark?: string;
  benchmarkOptions?: EvalSuiteBenchmarkOptions;
  profile?: EvalSuiteProfile;
  metricPacks?: EvalSuiteMetricPack[];
  metrics?: EvalSuiteMetricId[];
  datasetName?: string;
  caseConcurrency?: number;
  resultSubmissionBatchSize?: number;
  showCaseDetails?: boolean;
  /** See EvalSuiteOptions.sourceCommand — enables case-scoped reruns from the UI. */
  sourceCommand?: {
    command: string;
    workingDirectory?: string;
    timeoutMs?: number;
  };
};

export type EvalSuiteRunCaseResult = EvalCaseResult & {
  artifacts?: {
    rawResponse: string;
    finalAnswer?: string;
    sql?: string;
    toolCalls?: Array<{ name: string; arguments?: unknown; stepId?: string }>;
    chartSpec?: string;
    metadata?: Record<string, unknown>;
  };
};

export type EvalSuiteRunResult = {
  runId: string;
  datasetId: string;
  datasetName: string;
  benchmark?: string;
  profile?: string;
  metricPacks: string[];
  metrics: string[];
  extractors: string[];
  results: EvalSuiteRunCaseResult[];
  summary: EvalSuiteResult["summary"] & {
    metricsTable: Array<{
      metric: string;
      category: string;
      avgScore: number;
      passRate: number;
    }>;
    artifactSummary: Array<{
      artifact: string;
      extracted: number;
      total: number;
    }>;
  };
};

// ─── Wire types (EvalClient internals) ───────────────────────────────────────

export type EvalDatasetRow = {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: FreeformMetadata;
  currentVersionId?: string;
  createdAt: string;
  updatedAt: string;
};

export type EvalExampleRow = {
  id: string;
  datasetId: string;
  versionId?: string;
  input: string;
  output?: unknown;
  groundTruth?: string;
  goldenOutput?: string;

  context: EvalContext | null;
  helpers?: EvalHelpers | null;
  expectedTools?: ExpectedToolCall[] | null;
  metadata: FreeformMetadata;
  createdAt: string;
};

export type EvalRunRow = {
  id: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: string;
  datasetName?: string;
  projectId?: string;
  startedAt?: string | null;
  completedAt?: string | null;
  benchmarkMeta?: BenchmarkRunMeta | null;
};

/** A single previously-scored case, as returned by GET /runs/:runId/results. */
export type EvalResultRow = {
  id: string;
  runId: string;
  exampleId: string;
  agentOutput: string;
  metrics: Array<{
    metric: string;
    category: string;
    score: number;
    passed: boolean;
    detail?: string;
  }>;
  metadata?: FreeformMetadata;
  createdAt: string;
  updatedAt?: string;
};

export type InlineOutput = {
  exampleId: string;
  generatedOutput: string;

  actualTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;
  durationMs?: number;
  tokenUsage?: EvalTokenUsage;
  costUsd?: number;
  sqlExecutionTimeMs?: number;

  customMetrics?: {
    name: string;
    score: number;
    passed: boolean;
    detail?: string;
  }[];
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
};

export type InlineExecuteResponse = {
  runId: string;
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: Array<{
    exampleId: string;
    generatedOutput: string;
    groundTruth: string;
    artifacts?: {
      rawResponse: string;
      finalAnswer?: string;
      sql?: string;
      toolCalls?: Array<{ name: string; arguments?: unknown; stepId?: string }>;
      chartSpec?: string;
      metadata?: Record<string, unknown>;
    };

    actualTools?: ExpectedToolCall[];
    metrics: MetricScore[];
    score: number;
    passed: boolean;
    error?: string;
  }>;
};

// ─── Conversation eval types ─────────────────────────────────────────────────

export type ConversationMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
  turnIndex?: number;
};

export type ConversationToolCall = {
  name: string;
  arguments?: unknown;
  result?: unknown;
  error?: string;
};

export type ConversationAgentTurn = {
  output: string;
  messages?: ConversationMessage[];
  toolCalls?: ConversationToolCall[];
  state?: Record<string, unknown>;
  goalProgress?: number;
};

export type ConversationTurnSpec = {
  input: string;
  groundTruth: string;
  output?: unknown;

  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;
  trace?: EvalEvidenceResolver<EvalTraceEvidence>;
};

export type ConversationMetricName = SessionMetricName;

export type ConversationMetricsConfig = {
  perTurn?: BuiltInMetricsConfig;
  conversation?: ConversationMetricName[];
  session?: SessionMetricName[];
};

export type ConversationCustomTurnMetric = {
  name: string;
  fn: (
    generatedOutput: string,
    groundTruth: string | undefined,
    history: ConversationMessage[],
  ) => number | Promise<number>;
};

export type ConversationCustomMetric = {
  name: string;
  fn: (transcript: ConversationMessage[]) => number | Promise<number>;
};

export type ConversationEvalCase = {
  id: string;

  context?: EvalContext;
  helpers?: EvalHelpers;
  expectedTools?: ExpectedToolCall[];
  metadata?: FreeformMetadata;

  turns: ConversationTurnSpec[];
  agent: (
    history: ConversationMessage[],
    input: string,
    state?: Readonly<Record<string, unknown>>,
  ) => Promise<string | ConversationAgentTurn>;
  initialState?: Record<string, unknown>;
  stopWhenGoalReached?: boolean;
  customTurnMetrics?: ConversationCustomTurnMetric[];
  customConversationMetrics?: ConversationCustomMetric[];
  session?: EvalEvidenceResolver<EvalSessionEvidence>;
};

export type ConversationEvalSuiteOptions = {
  baseUrl?: string;
  datasetName: string;
  /** Optional project id to scope datasets and run summaries. */
  projectId?: string;
  /** Optional datasource id stored in example metadata for quality diagnostics. */
  datasourceId?: string;
  /** Max number of cases to execute concurrently (defaults to env or 2). */
  caseConcurrency?: number;
  agentVersion?: string;
  metrics?: ConversationMetricsConfig;
  cases: ConversationEvalCase[];
};

export type ConversationTurnResult = {
  turnIndex: number;

  input: string;

  generatedOutput: string;

  groundTruth?: string | null;

  actualTools?: ExpectedToolCall[];

  turnMetrics: MetricScore[];
  turnScore: number;
  durationMs: number;
  error?: string;
};

export type ConversationCaseResult = {
  id: string;
  turns: ConversationTurnResult[];
  conversationMetrics: MetricScore[];
  overallScore: number;
  passed: boolean;
  error?: string;
};

export type ConversationEvalSuiteResult = {
  datasetId: string;
  runId: string;
  results: ConversationCaseResult[];
  summary: {
    total: number;
    passed: number;
    failed: number;
    avgScore: number;
    avgTurns: number;
  };
};

// ─── Conversation wire types (EvalClient internals) ─────────────────────────

export type ConversationEvalDatasetRow = {
  id: string;
  projectId?: string;
  name: string;
  description: string;
  sourceType?: DatasetSourceType;
  sourceMetadata?: FreeformMetadata;
  createdAt: string;
  updatedAt: string;
};

export type ConversationEvalExampleRow = {
  id: string;
  datasetId: string;
  versionId?: string | null;
  turns: Array<{
    input?: string;
    userMessage?: string;
    groundTruth?: string | null;
    goldenResponse?: string | null;
    output?: unknown;
    context?: EvalContext;
    helpers?: EvalHelpers;
    expectedTools?: ExpectedToolCall[];
    metadata?: FreeformMetadata;
  }>;
  context?: EvalContext | null;
  helpers?: EvalHelpers | null;
  expectedTools?: ExpectedToolCall[] | null;
  metadata: FreeformMetadata;
  createdAt: string;
};

export type ConversationEvalRunRow = {
  id: string;
  datasetId: string;
  agentVersion: string;
  status: string;
  createdAt: string;
};

export type ConversationInlineOutput = {
  exampleId: string;
  session?: EvalSessionEvidence;
  stopReason?:
    | "agent_error"
    | "goal_reached"
    | "loop_detected"
    | "max_turns"
    | "policy_stop";
  turns: Array<{
    generatedOutput: string;

    actualTools?: ExpectedToolCall[];
    messages?: ConversationMessage[];
    toolCalls?: ConversationToolCall[];
    stateBefore?: Record<string, unknown>;
    stateAfter?: Record<string, unknown>;
    goalProgress?: number;
    metadata?: FreeformMetadata;
    durationMs?: number;
    customMetrics?: {
      name: string;
      score: number;
      passed: boolean;
      detail?: string;
    }[];
    trace?: EvalTraceEvidence;
  }>;
};

export type ConversationInlineExecuteResponse = {
  runId: string;
  total: number;
  passed: number;
  failed: number;
  avgScore: number;
  results: Array<{
    exampleId: string;
    turns: Array<{
      turnIndex: number;
      input: string;
      generatedOutput: string;
      groundTruth?: string | null;
      actualTools?: ExpectedToolCall[];
      turnMetrics: Array<{
        metric?: string;
        name?: string;
        category: string;
        score: number;
        passed: boolean;
        detail?: string;
        level?: EvalMetricLevel;
        component?: EvalMetricComponent;
        kind?: EvalMetricKind;
        value?: number | string | boolean;
        unit?: EvalMetricUnit;
        labels?: Record<string, string>;
      }>;
      turnScore: number;
      durationMs: number;
      error?: string;
    }>;
    conversationMetrics: Array<{
      metric?: string;
      name?: string;
      category?: string;
      score: number;
      passed: boolean;
      detail?: string;
      level?: EvalMetricLevel;
      component?: EvalMetricComponent;
      kind?: EvalMetricKind;
      value?: number | string | boolean;
      unit?: EvalMetricUnit;
      labels?: Record<string, string>;
    }>;
    overallScore: number;
    passed: boolean;
    error?: string;
  }>;
};

export type ComparisonPairStatus = "paired" | "missing_a" | "missing_b";

export type ComparisonConfidenceInterval = {
  mean: number;
  lo: number;
  hi: number;
  samples: number;
  alpha: number;
};

export type PairedComparisonStats = {
  nPaired: number;
  nMissingA: number;
  nMissingB: number;
  meanDelta: number | null;
  meanA: number | null;
  meanB: number | null;
  winRate: number | null;
  lossRate: number | null;
  tieRate: number | null;
  bootstrapCI: ComparisonConfidenceInterval | null;
  significant: boolean;
  direction: "improved" | "regressed" | "inconclusive";
};

export type ConversationVersionComparisonResult = {
  dataset: { id: string; name: string };
  versionA: { runId: string; agentVersion: string; completedAt: string | null };
  versionB: { runId: string; agentVersion: string; completedAt: string | null };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  stats: PairedComparisonStats;
  cases: Array<{
    exampleId: string;
    caseId: string | null;
    scoreA: number;
    scoreB: number;
    delta: number;
    status: "improved" | "regressed" | "unchanged";
    pairStatus: ComparisonPairStatus;
    turnsA: unknown[];
    turnsB: unknown[];
    conversationMetricsA: unknown[];
    conversationMetricsB: unknown[];
  }>;
};
