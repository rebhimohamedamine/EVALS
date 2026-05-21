export type ExperimentMetricDirection =
  | "higher_is_better"
  | "lower_is_better";

export type RepositoryExperimentVariant = {
  id: string;
  label: string;
  ref: string;
};

export type RepositoryExperimentDefinition = {
  id: string;
  name: string;
  type: "git_compare";
  datasetName: string;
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
  datasetName: string;
  /** @deprecated Use datasetName. */
  suiteId?: string;
  status: RepositoryExperimentRunStatus;
  primaryMetric: RepositoryExperimentDefinition["primaryMetric"];
  metrics: string[];
  guardrails: RepositoryExperimentDefinition["guardrails"];
  variants: RepositoryExperimentRunVariant[];
  model: string | null;
  keepWorktrees: boolean;
  comparison: unknown | null;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  errorMessage: string | null;
};
