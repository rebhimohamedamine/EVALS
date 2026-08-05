import type { PairedComparisonStats } from "./comparison-stats";

export type ExperimentMetricDirection =
  | "higher_is_better"
  | "lower_is_better";

export type RepositoryExperimentVariant = {
  id: string;
  label: string;
  ref: string;
};

export type RepositoryExperimentCommand = {
  command: string;
  workingDirectory?: string;
  timeoutMs?: number;
};

export type RepositoryExperimentServer = RepositoryExperimentCommand & {
  healthUrl: string;
  portEnv?: string;
  readyTimeoutMs?: number;
};

export type RepositoryExperimentMetricConfig = {
  primary: string;
  optimize: "higher" | "lower";
  secondary?: string[];
};

export type RepositoryExperimentDataset = {
  name: string;
  snapshot: boolean;
};

export type RepositoryExperimentRuntime = {
  isolation: "process";
  prepare?: RepositoryExperimentCommand;
  server: RepositoryExperimentServer;
};

export type RepositoryExperimentAdapter = RepositoryExperimentCommand & {
  id: string;
  parserVersion?: string;
};

export type RepositoryExperimentExecution = {
  repetitions: number;
  caseConcurrency: number;
};

export type RepositoryExperimentTokenUsage = {
  prompt: number | null;
  completion: number | null;
  total: number | null;
  source: "provider" | "estimated" | "missing";
};

export type RepositoryExperimentGuardrailConfig = Record<
  string,
  {
    maxDrop?: number;
    maxIncrease?: number;
    maxIncreasePct?: number;
  }
>;

export type RepositoryExperimentResult = {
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
  cases: Array<{
    id: string;
    input?: unknown;
    expected?: unknown;
    output?: unknown;
    score?: number;
    passed?: boolean;
    latencyMs?: number;
    tokens?: RepositoryExperimentTokenUsage;
    costUsd?: number;
    error?: string;
    errorMessage?: string;
    artifacts?: Record<string, unknown>;
    rawResponsePath?: string;
    metadata?: Record<string, unknown>;
  }>;
};

export type RepositoryExperimentCaseComparison = {
  caseId: string;
  status: "improved" | "regressed" | "unchanged" | "missing";
  scoreDelta: number | null;
  latencyDeltaMs: number | null;
  totalTokensDelta: number | null;
  costDeltaUsd: number | null;
  baseline?: RepositoryExperimentResult["cases"][number];
  candidate?: RepositoryExperimentResult["cases"][number];
  metadata?: Record<string, unknown>;
};

export type RepositoryExperimentGuardrailResult = {
  metric: string;
  baselineValue: number | null;
  candidateValue: number | null;
  delta: number | null;
  threshold: number | null;
  passed: boolean;
  reason?: string;
};

export type RepositoryExperimentComparison = {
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
  metrics: Array<{
    metric: string;
    baseline: number | null;
    candidate: number | null;
    delta: number | null;
    deltaPct: number | null;
  }>;
  guardrails: RepositoryExperimentGuardrailResult[];
  stats?: {
    primaryMetric: PairedComparisonStats & {
      metric: string;
      optimize: "higher" | "lower";
    };
    quality: PairedComparisonStats;
  };
  conclusion: string;
};

export type RepositoryExperimentDefinition = {
  id: string;
  name: string;
  type: "git_compare";
  repositoryId?: string;
  datasetId?: string;
  datasetName: string;
  dataset: RepositoryExperimentDataset;
  model?: string;
  /** @deprecated Use datasetName. */
  suiteId?: string;
  baselineVariantId: string;
  variants: [RepositoryExperimentVariant, RepositoryExperimentVariant];
  primaryMetric: {
    name: string;
    direction: ExperimentMetricDirection;
  };
  metrics: string[];
  guardrails: Array<{
    metric: string;
    direction: ExperimentMetricDirection;
    maxRegression: number;
  }>;
  guardrailConfig?: RepositoryExperimentGuardrailConfig;
  prepare?: RepositoryExperimentCommand;
  server?: RepositoryExperimentServer;
  eval?: RepositoryExperimentCommand;
  metricConfig?: RepositoryExperimentMetricConfig;
  runtime?: RepositoryExperimentRuntime;
  adapter?: RepositoryExperimentAdapter;
  execution: RepositoryExperimentExecution;
  slices: string[];
};

export type RepositorySuiteDefinition = {
  id: string;
  name?: string;
  datasetName: string;
  workingDirectory: string;
  command: string;
  metrics?: string[];
  execution?: {
    caseConcurrency?: number;
    variantConcurrency?: number;
    timeoutMs?: number;
  };
};

export type RepositoryExperimentSummary = {
  id: string;
  name: string;
  datasetName: string;
  /** @deprecated Use datasetName. */
  suiteId?: string;
  baselineVariantId: string;
  primaryMetric: RepositoryExperimentDefinition["primaryMetric"];
  filePath: string;
};

export type RegisteredExperimentRepository = {
  id: string;
  name: string;
  path: string;
  experimentsPath: string;
  suiteRegistryPath?: string;
  runner: "qwery-core";
};

export type RepositoryExperimentDetail = {
  repository: RegisteredExperimentRepository;
  experiment: RepositoryExperimentDefinition;
  suite: RepositorySuiteDefinition | null;
  filePath: string;
};

export type RepositoryExperimentRunStatus =
  | "queued"
  | "running"
  | "completed"
  | "failed"
  | "cancelled";

export type RepositoryExperimentRunVariant = {
  variantId: string;
  label: string;
  gitRef: string;
  gitSha: string;
  agentVersion: string;
  worktreePath: string | null;
  evalRunId: string | null;
  serverUrl: string | null;
  command: string | null;
  exitCode: number | null;
  resultPath?: string | null;
  result?: RepositoryExperimentResult | null;
  repetitionResults?: RepositoryExperimentResult[];
  startedAt: string | null;
  completedAt: string | null;
  status: RepositoryExperimentRunStatus;
  errorMessage: string | null;
  logs: string[];
};

export type RepositoryExperimentRun = {
  id: string;
  repositoryId: string;
  experimentId: string;
  datasetId: string;
  datasetName: string;
  dataset: RepositoryExperimentDataset;
  /** @deprecated Use datasetName. */
  suiteId?: string;
  status: RepositoryExperimentRunStatus;
  primaryMetric: RepositoryExperimentDefinition["primaryMetric"];
  metrics: string[];
  guardrails: RepositoryExperimentDefinition["guardrails"];
  guardrailConfig?: RepositoryExperimentGuardrailConfig;
  prepare?: RepositoryExperimentCommand;
  server?: RepositoryExperimentServer;
  eval?: RepositoryExperimentCommand;
  metricConfig?: RepositoryExperimentMetricConfig;
  runtime?: RepositoryExperimentRuntime;
  adapter?: RepositoryExperimentAdapter;
  execution: RepositoryExperimentExecution;
  manifest?: RepositoryExperimentRunManifest | null;
  datasetSnapshotPath?: string | null;
  variants: RepositoryExperimentRunVariant[];
  model: string | null;
  keepWorktrees: boolean;
  comparison: RepositoryExperimentComparison | null;
  caseComparisons?: RepositoryExperimentCaseComparison[];
  guardrailResults?: RepositoryExperimentGuardrailResult[];
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
};

export type RepositoryExperimentRunManifest = {
  schemaVersion: 1;
  trustedLocalExecution: true;
  repositoryId: string;
  experimentId: string;
  harnessSha: string | null;
  dataset: {
    id: string;
    name: string;
    versionId: string | null;
    contentHash: string;
    snapshotPath: string;
    rowCount: number;
  };
  adapter: {
    id: string;
    parserVersion: string | null;
  };
  model: string | null;
  execution: RepositoryExperimentExecution;
  runtime: {
    isolation: "process";
    platform: NodeJS.Platform;
    arch: string;
    node: string;
    bun: string | null;
  };
  variants: Array<{
    id: string;
    gitRef: string;
    gitSha: string;
    lockfileHash: string | null;
    packageManager: string | null;
  }>;
  environment: Record<string, string>;
  createdAt: string;
};
