import type { FailedCaseSummary } from "./failed-cases";

export type RunSummaryReport = {
  kind: "run_summary";
  run: {
    id: string;
    datasetId: string;
    agentVersion: string;
    status: string;
    createdAt: Date;
    completedAt: Date | null;
  };
  totalCases: number;
  passRate: number;
  avgScore: number;
  categoryAvgScores: Record<string, number>;
  categoryPassRates: Record<string, number>;
  overallMetricAvgScores: Record<string, number>;
  overallMetricPassRates: Record<string, number>;
  worstCases: FailedCaseSummary[];
};

export type RegressionMetricDelta = {
  metric: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  percent: number | null;
};

export type RegressionReport = {
  kind: "regression";
  fromRunId: string;
  toRunId: string;
  thresholdPct: number;
  conclusion: string;
  regressions: RegressionMetricDelta[];
  improvements: RegressionMetricDelta[];
  sampleRegressedCases: Array<{
    exampleId: string;
    scoreBefore: number;
    scoreAfter: number;
    delta: number;
  }>;
};

export type McpReport = RunSummaryReport | RegressionReport;
