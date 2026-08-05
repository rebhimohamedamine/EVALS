import type { DatasetExample, EvaluationMetricsConfig } from "./evaluation";

export type EvaluationArtifactToolCall = {
  name: string;
  arguments?: unknown;
  stepId?: string;
};

export type EvaluationArtifacts = {
  rawResponse: string;
  finalAnswer?: string;
  sql?: string;
  toolCalls?: EvaluationArtifactToolCall[];
  chartSpec?: string;
  metadata?: Record<string, unknown>;
};

export type MetricDomain =
  | "sql"
  | "agent"
  | "rag"
  | "tool"
  | "chart"
  | "generic";

export type MetricExecutionType = "code" | "llm_judge" | "hybrid";
export type MetricScope = "case" | "span" | "trace" | "session";

export type MetricDefinition = {
  id: string;
  name: string;
  domain: MetricDomain;
  type: MetricExecutionType;
  scope: MetricScope;
  requires: string[];
  description?: string;
};

export type EvaluationContext = {
  case: DatasetExample;
  artifacts: EvaluationArtifacts;
  datasetContext?: Record<string, unknown> | null;
  trace?: unknown;
  session?: unknown;
  goldenOutput: string;
};

export type Extractor = {
  id: string;
  extract: (output: string) => Partial<EvaluationArtifacts>;
};

export type NormalizedRunConfig = {
  metrics: string[];
  metricConfig: EvaluationMetricsConfig;
  extractors: string[];
  context?: {
    judgeModel?: string;
    cacheArtifacts?: boolean;
  };
};
