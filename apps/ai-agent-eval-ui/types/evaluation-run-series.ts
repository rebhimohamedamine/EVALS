export type TestRunOrigin =
  | "benchmark"
  | "pipeline"
  | "script"
  | "evaluation";

export type TestRunVersion = {
  runId: string;
  version: number;
  agentVersion: string;
  /** LLM / agent model used for this version when known (from result
   *  `connectorResponse.model`, else `agentVersion`). */
  model: string;
  origin: TestRunOrigin;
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
  /** Whether this run actually scored every case in its dataset — not just
   *  `status === "completed"`, which a killed run's process never sets. */
  isComplete: boolean;
  completedCases: number;
  datasetSize: number;
};

export type TestRunSeries = {
  id: string;
  identifier: string;
  projectId: string;
  turnType: "single-turn" | "multi-turn";
  sourceType: "dataset" | "benchmark";
  datasetId: string;
  datasetName: string;
  benchmark: Record<string, unknown> | null;
  latestVersion: number;
  versionCount: number;
  latest: TestRunVersion;
  versions: TestRunVersion[];
};

export type TestRunsResponse = {
  projectId: string;
  series: TestRunSeries[];
  warnings?: string[];
  summary: {
    seriesCount: number;
    runCount: number;
    singleTurnCount: number;
    multiTurnCount: number;
    benchmarkCount: number;
  };
};

/** One metric's result for a single case — shared shape across benchmark,
 *  single-turn, and multi-turn detail views. `detail` is the human-readable
 *  explanation of why the metric scored the way it did. */
export type CaseMetric = {
  name: string;
  category: string;
  score: number;
  passed: boolean;
  detail: string | null;
  details: Record<string, unknown> | null;
};

/** Benchmark cases carry structured execution-comparison data (golden vs.
 *  predicted rows) inside `details.execution` — narrower than the generic
 *  `CaseMetric.details` bag so BenchmarkRunsView can render it directly. */
export type BenchmarkCaseMetric = Omit<CaseMetric, "details"> & {
  details: {
    execution?: {
      goldenRows: Array<Record<string, unknown>>;
      predictedRows: Array<Record<string, unknown>>;
      goldenRowCount: number;
      predictedRowCount: number;
      truncated: boolean;
      recomputed?: boolean;
    };
  } | null;
};

export type BenchmarkRunDetail = {
  run: {
    id: string;
    benchmarkId: string;
    title: string;
    version: string | null;
    agentVersion: string;
    status: string;
    createdAt: string;
    completedAt: string | null;
    connector: string | null;
    model: string;
    /** Whether POST /runs/:runId/rerun-cases can act on this run — false for
     *  runs with neither a stored replay command nor a callable agentUrl. */
    rerunnable: boolean;
    /** Whether this run actually scored every case in its dataset — not just
     *  `status === "completed"`, which a killed run's process never sets. */
    isComplete: boolean;
    completedCases: number;
    datasetSize: number;
    /** The official, non-decomposable metric for benchmarks that aren't
     *  scored by averaging per-case metrics (e.g. RelBench's roc_auc / nmae,
     *  set once at run creation) — null for benchmarks that don't set one. */
    benchmarkSummary: Record<string, unknown> | null;
  };
  summary: {
    totalCases: number;
    passedCases: number;
    failedCases: number;
    passRate: number;
    avgLatencyMs: number | null;
  };
  metrics: Array<{
    name: string;
    category: string;
    avgScore: number;
    passRate: number;
    count: number;
  }>;
  difficulty: BenchmarkBreakdownRow[];
  domains: BenchmarkBreakdownRow[];
  /** Every difficulty value seen across the whole run, for the filter
   *  dropdown — `cases` below is just the current page. */
  difficultyOptions: string[];
  /** Every case's score, in run order, across the whole run — not just the
   *  current page — for the "Score evolution" chart on in-progress runs. */
  scoreEvolution: number[];
  casesPagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
  /** The current page of cases only — filtered and paginated server-side,
   *  per `casesPagination` (see GET /benchmarks/runs/:runId/detail). */
  cases: Array<{
    id: string;
    exampleId: string;
    caseId: string;
    index: number;
    question: string;
    predictedSql: string;
    goldenSql: string;
    finalAnswer: string;
    passed: boolean;
    score: number;
    latencyMs: number | null;
    difficulty: string;
    domain: string;
    connector: string;
    model: string;
    metrics: BenchmarkCaseMetric[];
  }>;
};

export type BenchmarkBreakdownRow = {
  label: string;
  total: number;
  passed: number;
  passRate: number;
};

/** Shared run-summary shape for the single-turn and multi-turn detail
 *  endpoints — same fields as BenchmarkRunDetail's `run` block minus the
 *  benchmark-only fields (benchmarkId/title/version/connector/model). */
export type RunDetailSummary = {
  totalCases: number;
  passedCases: number;
  failedCases: number;
  passRate: number;
  avgScore: number;
};

export type EvaluationRunDetail = {
  run: {
    id: string;
    datasetId: string;
    datasetName: string;
    agentVersion: string;
    status: string;
    createdAt: string;
    completedAt: string | null;
    rerunnable: boolean;
    isComplete: boolean;
    completedCases: number;
    datasetSize: number;
  };
  summary: RunDetailSummary & { avgLatencyMs: number | null };
  metrics: Array<{
    name: string;
    category: string;
    avgScore: number;
    passRate: number;
    count: number;
  }>;
  cases: Array<{
    id: string;
    exampleId: string;
    index: number;
    input: string;
    groundTruth: string;
    agentOutput: string;
    passed: boolean;
    score: number;
    latencyMs: number | null;
    metrics: CaseMetric[];
  }>;
};

export type ConversationRunDetail = {
  run: {
    id: string;
    datasetId: string;
    datasetName: string;
    agentVersion: string;
    status: string;
    createdAt: string;
    completedAt: string | null;
    isComplete: boolean;
    completedCases: number;
    datasetSize: number;
  };
  summary: RunDetailSummary;
  metrics: Array<{
    name: string;
    category: string;
    avgScore: number;
    passRate: number;
    count: number;
  }>;
  cases: Array<{
    id: string;
    exampleId: string;
    index: number;
    turns: Array<{
      turnIndex: number;
      userMessage: string;
      agentResponse: string;
      goldenResponse: string;
      turnMetrics: CaseMetric[];
      turnScore: number;
      durationMs: number | null;
      error: string | null;
    }>;
    conversationMetrics: CaseMetric[];
    overallScore: number;
    passed: boolean;
  }>;
};
