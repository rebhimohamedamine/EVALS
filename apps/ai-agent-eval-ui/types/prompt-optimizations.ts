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
