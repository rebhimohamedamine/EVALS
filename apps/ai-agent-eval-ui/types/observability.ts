export type DashboardProjectItem = {
  projectId: string;
  name: string;
  traceCount: number;
  experimentCount: number;
  owner: string | null;
  lastActive: string | null;
  bookmarked: boolean;
};

export type DashboardTraceListItem = {
  traceId: string;
  conversationId: string;
  conversationSlug: string;
  startTime: string;
  inputValue: string;
  outputValue: string;
  model: string;
  spanCount: number;
  durationMs: number;
  status: "ok" | "error";
  tokens: { total: number; prompt?: number; completion?: number };
  cost?: { usd: number | null };
  toolCalls: string[];
};

export type DashboardSpan = {
  spanId: string;
  parentSpanId: string | null;
  operationName: string;
  startTimeUs: number;
  durationMs: number;
  status: "ok" | "error";
  attributes: Record<string, string>;
  events: Array<{ name: string; timestamp: string; message?: string }>;
};

export type DashboardTraceDetail = {
  traceId: string;
  spanCount: number;
  rootOperation: string;
  spans: DashboardSpan[];
};

export type DashboardProjectSpanListItem = {
  traceId: string;
  spanId: string;
  sequence: number;
  operationName: string;
  durationMs: number;
  status: "ok" | "error";
  startedAt: string;
};

export type ObservabilityStream = {
  id: string;
  name: string;
  source: string;
  lastActivity: string;
  traceCount: number;
};

export type ObservabilityTrace = {
  traceId: string;
  streamId: string;
  sessionId: string;
  createdAt: string;
  input: {
    role: string;
    prompt: string;
    context: string;
  };
  output: string;
  agentDecision: boolean | null;
  toolErrorRate: number | null;
  toolSelectionQuality: boolean | null;
  spanCount: number;
  durationMs: number;
  model: string;
  status: "ok" | "error";
  totalTokens: number;
  promptTokens?: number;
  completionTokens?: number;
  costUsd?: number | null;
  toolCalls: string[];
};

export type ExperimentSummary = {
  id: string;
  name: string;
  model: string;
  dataset: string;
  status: "running" | "completed" | "failed";
  score: number;
  traces: number;
  sessions: number;
  spans: number;
  createdAt: string;
};

export type TraceDatasetStats = {
  traces: number;
  sessions: number;
  spans: number;
  toolCalls: number;
  toolSteps: number;
};

export type TraceDetailMetrics = {
  sessionId: string;
  spanCount: number;
  toolCalls: number;
  toolSteps: number;
};

export type DashboardMetricItem = {
  id: string;
  name: string;
  description: string;
  type: string;
  level: string;
  tags: string[];
  projectCount: number | null;
  owner: string | null;
  ownerInitials: string | null;
  updatedAt: string | null;
  prompt: string | null;
  rubric: string | null;
  model: string | null;
  judgeCount: number | null;
  stepByStepReasoning: boolean | null;
  definitionSource: string | null;
  selectionStorage: string | null;
  requiredInputs: string[];
  scoringMethod: string | null;
  passCondition: string | null;
  rubricId: string | null;
  rubricVersion: string | null;
  runtimeInputs: string[];
};
