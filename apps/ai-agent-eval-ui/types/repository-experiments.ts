export type ExperimentRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type RepositoryExperimentSummary = {
  id: string;
  name: string;
  datasetName: string;
  baselineVariantId: string;
  primaryMetric: {
    name: string;
    direction: "higher_is_better" | "lower_is_better";
  };
  filePath: string;
};

export type ExperimentTokenUsage = {
  prompt: number | null;
  completion: number | null;
  total: number | null;
  source: "provider" | "estimated" | "missing";
};

export type ExperimentCase = {
  id: string;
  input?: unknown;
  expected?: unknown;
  output?: unknown;
  score?: number;
  passed?: boolean;
  latencyMs?: number;
  tokens?: ExperimentTokenUsage;
  costUsd?: number;
  error?: string;
  errorMessage?: string;
  artifacts?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
};

export type ExperimentResult = {
  summary: Record<string, unknown> & {
    total?: number;
    passed?: number;
    failed?: number;
    successRate?: number;
    avgScore?: number;
    latencyMsAvg?: number;
    promptTokens?: number | null;
    completionTokens?: number | null;
    totalTokens?: number | null;
    costUsd?: number;
  };
  cases: ExperimentCase[];
};

export type ExperimentRunVariant = {
  variantId: string;
  label: string;
  gitRef: string;
  gitSha: string;
  commitMessage?: string | null;
  authorName?: string | null;
  committedAt?: string | null;
  status: ExperimentRunStatus;
  result?: ExperimentResult | null;
  errorMessage: string | null;
};

export type ExperimentCaseComparison = {
  caseId: string;
  status: "improved" | "regressed" | "unchanged" | "missing";
  scoreDelta: number | null;
  latencyDeltaMs: number | null;
  totalTokensDelta: number | null;
  costDeltaUsd: number | null;
  baseline?: ExperimentCase;
  candidate?: ExperimentCase;
  metadata?: Record<string, unknown>;
};

export type ExperimentMetricComparison = {
  metric: string;
  baseline: number | null;
  candidate: number | null;
  delta: number | null;
  deltaPct: number | null;
};

export type ExperimentGuardrailResult = {
  metric: string;
  baselineValue: number | null;
  candidateValue: number | null;
  delta: number | null;
  threshold: number | null;
  passed: boolean;
  reason?: string;
};

export type ExperimentPairedStats = {
  nPaired: number;
  nMissingA: number;
  nMissingB: number;
  meanDelta: number | null;
  meanA: number | null;
  meanB: number | null;
  winRate: number | null;
  lossRate: number | null;
  tieRate: number | null;
  bootstrapCI: {
    mean: number;
    lo: number;
    hi: number;
    samples: number;
    alpha: number;
  } | null;
  significant: boolean;
  direction: "improved" | "regressed" | "inconclusive";
};

export type ExperimentComparison = {
  winner: "baseline" | "candidate" | "tie" | "inconclusive";
  valid: boolean;
  primaryMetric: {
    name: string;
    direction: "higher" | "lower";
    baseline: number | null;
    candidate: number | null;
    delta: number | null;
    deltaPct: number | null;
  };
  summary: {
    improved: number;
    regressed: number;
    unchanged: number;
    missing: number;
  };
  metrics: ExperimentMetricComparison[];
  guardrails: ExperimentGuardrailResult[];
  stats?: {
    primaryMetric: ExperimentPairedStats & {
      metric: string;
      optimize: "higher" | "lower";
    };
    quality: ExperimentPairedStats;
  };
  conclusion: string;
};

export type RepositoryExperimentRun = {
  id: string;
  repositoryId: string;
  experimentId: string;
  datasetId: string;
  datasetName: string;
  status: ExperimentRunStatus;
  primaryMetric: {
    name: string;
    direction: "higher_is_better" | "lower_is_better";
  };
  metrics: string[];
  variants: ExperimentRunVariant[];
  model: string | null;
  comparison: ExperimentComparison | null;
  caseComparisons?: ExperimentCaseComparison[];
  guardrailResults?: ExperimentGuardrailResult[];
  execution: {
    repetitions: number;
    caseConcurrency: number;
  };
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
};

export type ExperimentWorkspaceData = {
  repository: {
    id: string;
    name: string;
  } | null;
  experiments: RepositoryExperimentSummary[];
  runs: RepositoryExperimentRun[];
  error: string | null;
};
