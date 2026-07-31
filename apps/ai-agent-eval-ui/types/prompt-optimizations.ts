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
  prompts: Record<string, PromptJson>;
};

export type PromptOptimizationsWorkspaceData = {
  reports: PromptOptimizationReportSummary[];
  selected: PromptOptimizationReport | null;
  error: string | null;
};
