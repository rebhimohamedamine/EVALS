export type PromptOptimizationAlgorithm = "GEPA" | "MIPROv2";

export type PromptOptimizationLegacyMetric =
  | "equals"
  | "json_schema"
  | "geval"
  | "levenshtein";

export type PromptOptimizationTargetType =
  | "connector"
  | "agentUrl"
  | "llm_integration"
  | "eval_agent";

export type PromptOptimizationTarget = {
  type: PromptOptimizationTargetType;
  id?: string;
  url?: string;
};

export type GepaConfig = {
  iterations?: number;
  paretoSize?: number;
  minibatchSize?: number;
  patience?: number;
  seed?: number;
  tieBreaker?: "prefer_child" | "prefer_root" | "random";
};

export type Miprov2Config = {
  numCandidates?: number;
  numTrials?: number;
  minibatchSize?: number;
  minibatchFullEvalSteps?: number;
  maxBootstrappedDemos?: number;
  maxLabeledDemos?: number;
  numDemonstrationSets?: number;
  seed?: number;
  searchStrategy?: "tpe" | "epsilon_greedy";
  epsilon?: number;
};

export type PromptOptimizationRunConfig = {
  maxConcurrent?: number;
  maxGenerationCalls?: number;
  maxRewriteCalls?: number;
};

export type PromptOptimizationMetricsConfig = {
  sql?: string[];
  chart?: string[];
  tool?: string[];
  overall?: string[];
  span?: string[];
  trace?: string[];
  session?: string[];
};

export type PromptOptimizationReportSummary = {
  id: string;
  projectId: string;
  label: string;
  algorithm: string;
  bestId: string;
  goldenCount: number;
  baselineScore: number | null;
  bestScore: number | null;
  createdAt: string;
};

export type PromptOptimizationAcceptedIteration = {
  iteration: number;
  beforeId: string;
  afterId: string;
  beforeScore: number;
  afterScore: number;
  delta: number;
};

export type PromptOptimizationMetricScore = {
  name: string;
  category?: string;
  score: number;
  passed?: boolean;
  detail?: string;
};

export type PromptOptimizationCandidateScore = {
  goldenId: string;
  goldenIndex: number;
  input: string;
  expectedOutput?: string;
  actualOutput: string;
  scoresByMetric: Record<string, number>;
  aggregate: number;
  metrics: PromptOptimizationMetricScore[];
};

export type PromptJson =
  | { textTemplate: string }
  | { messagesTemplate: Array<{ role: string; content: string }> };

export type PromptOptimizationReport = PromptOptimizationReportSummary & {
  optimizationId: string;
  acceptedIterations: PromptOptimizationAcceptedIteration[];
  parents: Record<string, string | null>;
  scores: Record<string, PromptOptimizationCandidateScore[]>;
  /** DeepEval-shaped archive: candidateId → per-golden aggregates. */
  paretoScores?: Record<string, number[]>;
  prompts: Record<string, PromptJson>;
  target?: PromptOptimizationTarget;
  gepa?: GepaConfig;
  miprov2?: Miprov2Config;
  metricPacks?: string[];
  metricsConfig?: PromptOptimizationMetricsConfig;
  engine?: "legacy" | "sdk";
  runConfig?: PromptOptimizationRunConfig;
  usage?: {
    generationCalls: number;
    rewriteCalls: number;
    charsIn: number;
    charsOut: number;
  };
};

export type PromptOptimizationLiveTrial = {
  candidateId: string;
  score: number;
  accepted: boolean;
  bestId: string;
  bestScore: number;
  prompt: PromptJson | Record<string, unknown>;
  iteration: number;
  totalIterations: number;
  percent: number;
  metric: string;
};

export type PromptOptimizationLogLine = {
  id: string;
  level: "info" | "warn" | "error";
  message: string;
  at: string;
};

export type PromptOptimizationStreamEvent =
  | { type: "heartbeat"; at?: string }
  | { type: "log"; level: "info" | "warn" | "error"; message: string }
  | ({ type: "trial" } & PromptOptimizationLiveTrial)
  | {
      type: "result";
      report: PromptOptimizationReport;
      promptStudio: { promptId: string; version: number } | null;
    }
  | { type: "error"; error: string };

export type PromptOptimizationsWorkspaceData = {
  reports: PromptOptimizationReportSummary[];
  selected: PromptOptimizationReport | null;
  error: string | null;
};
