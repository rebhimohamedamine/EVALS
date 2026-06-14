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
