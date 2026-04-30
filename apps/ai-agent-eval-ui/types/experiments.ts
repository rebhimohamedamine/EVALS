export type EvaluationRunStatus = "running" | "completed" | "failed" | "reviewed";

export type BenchmarkType = "BIRD" | "Spider" | "Internal";

export type EvaluationStatus = "Passed" | "Failed" | "Pending" | "Reviewed";

export type SqlValidity = "Valid" | "Invalid" | "Unknown";

export type FailureCategory =
  | "None"
  | "Syntax issue"
  | "Wrong join"
  | "Wrong aggregation"
  | "Schema linking issue"
  | "Hallucinated table"
  | "Tool failure"
  | "Execution timeout"
  | "Parsing issue";

export type RunMetricPoint = {
  label: string;
  value: number;
};

export type CaseSpanBreakdown = {
  total: number;
  tool: number;
  retriever: number;
  llm: number;
  chain: number;
};

export type EvaluationCase = {
  id: string;
  traceId: string;
  sessionId: string;
  comparisonKey: string;
  exampleId: string;
  databaseId: string;
  question: string;
  groundTruthSql: string | null;
  agentGeneratedSql: string | null;
  executionResult: EvaluationStatus;
  exactMatchResult: EvaluationStatus;
  softMatchScore: number;
  sqlValidity: SqlValidity;
  failureType: string;
  errorCategory: FailureCategory;
  retryAttempts: number;
  toolCallsUsed: string[];
  traceLink: string;
  spanBreakdown: CaseSpanBreakdown;
  finalAnswer: string;
  latencyMs: number;
  costUsd: number;
  reviewerNotes: string;
  annotationStatus: "Pending" | "Reviewed" | "Overridden";
  createdAt: string;
  tags: string[];
  toolCallSuccessRate: number;
  traceCoverage: number;
};

export type EvaluationRun = {
  id: string;
  runName: string;
  datasetName: string;
  benchmarkType: BenchmarkType;
  modelUsed: string;
  agentVersion: string;
  promptVersion: string;
  evaluationStrategy: string;
  totalExamples: number;
  passed: number;
  failed: number;
  executionAccuracy: number;
  exactMatch: number;
  softMatchF1: number;
  latencyAvgMs: number;
  costUsd: number;
  createdBy: {
    name: string;
    email: string;
  };
  createdAt: string;
  runStatus: EvaluationRunStatus;
  traceCoverage: number;
  toolCallSuccessRate: number;
  hallucinationScore: number;
  sqlValidityScore: number;
  schemaLinkingScore: number;
  retryCount: number;
  failureCategoryDistribution: Array<{ category: FailureCategory; count: number }>;
  annotationCoverage: number;
  reviewerStatus: "Needs review" | "In review" | "Reviewed";
  cases: EvaluationCase[];
};

export type ExperimentsSummary = {
  totalRuns: number;
  bestEmScore: number;
  bestExecutionAccuracy: number;
  latestRun: string | null;
  averageCost: number;
  averageLatencyMs: number;
  failureRateTrend: RunMetricPoint[];
  mostCommonFailureType: FailureCategory;
};

export type ExperimentsDashboardData = {
  projectId: string;
  projectName: string;
  runs: EvaluationRun[];
  summary: ExperimentsSummary;
  filterOptions: {
    datasets: string[];
    models: string[];
    benchmarks: BenchmarkType[];
    promptVersions: string[];
  };
};
