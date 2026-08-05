export type CaseDiffStatus = "improved" | "regressed" | "unchanged";

export type PairStatus = "paired" | "missing_a" | "missing_b";

export type ConfidenceInterval = {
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
  bootstrapCI: ConfidenceInterval | null;
  significant: boolean;
  direction: "improved" | "regressed" | "inconclusive";
};

export type CaseDiff = {
  exampleId: string;
  caseId: string | null;
  input: string | null;
  groundTruth: string | null;
  agentOutputA: string | null;
  agentOutputB: string | null;
  scoreA: number;
  scoreB: number;
  delta: number;
  status: CaseDiffStatus;
  pairStatus: PairStatus;
  operational: {
    latencyMsA: number | null;
    latencyMsB: number | null;
    promptTokensA: number;
    promptTokensB: number;
    completionTokensA: number;
    completionTokensB: number;
    totalTokensA: number;
    totalTokensB: number;
    costUsdA: number;
    costUsdB: number;
  };
  metricsA: Array<{ metric: string; category: string; score: number; passed: boolean }>;
  metricsB: Array<{ metric: string; category: string; score: number; passed: boolean }>;
};

export type OperationalSummary = {
  totalCases: number;
  failedCases: number;
  successRate: number;
  avgScore: number;
  avgLatencyMs: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  examplesWithOperationalData: number;
};

export type OperationalDelta = {
  avgLatencyMs: number | null;
  totalPromptTokens: number;
  totalCompletionTokens: number;
  totalTokens: number;
  totalCostUsd: number;
  totalTokensPct: number | null;
  totalCostPct: number | null;
};

export type MetricDelta = {
  metric: string;
  before: number | null;
  after: number | null;
  delta: number | null;
  percent: number | null;
  winRate: number | null;
};

export type ComparisonDiagnostics = {
  valid: boolean;
  reasons: string[];
  caseCounts: {
    dataset: number;
    beforeResults: number;
    afterResults: number;
    paired: number;
    missingBefore: number;
    missingAfter: number;
  };
  metrics: MetricDelta[];
  conclusion: string;
};

export type VersionSummary = {
  runId: string;
  agentVersion: string;
  completedAt: string | null;
  isComplete: boolean;
  completedCases: number;
  totalCases: number;
};

export type VersionComparisonResult = {
  dataset: { id: string; name: string };
  versionA: VersionSummary;
  versionB: VersionSummary;
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    successRateA: number;
    successRateB: number;
    avgScoreA: number;
    avgScoreB: number;
    avgDelta: number;
  };
  operational: {
    variantA: OperationalSummary;
    variantB: OperationalSummary;
    delta: OperationalDelta;
  };
  stats: PairedComparisonStats;
  diagnostics: ComparisonDiagnostics;
  cases: CaseDiff[];
};
