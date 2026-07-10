export type TestRunOrigin =
  | "benchmark"
  | "pipeline"
  | "script"
  | "evaluation";

export type TestRunVersion = {
  runId: string;
  version: number;
  agentVersion: string;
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
    metrics: Array<{
      name: string;
      category: string;
      score: number;
      passed: boolean;
      detail: string | null;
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
    }>;
  }>;
};

export type BenchmarkBreakdownRow = {
  label: string;
  total: number;
  passed: number;
  passRate: number;
};
