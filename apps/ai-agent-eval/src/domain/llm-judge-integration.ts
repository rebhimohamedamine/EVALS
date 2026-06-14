export type LLMJudgeProvider =
  | "openai"
  | "anthropic"
  | "gemini"
  | "vertex"
  | "azure_openai"
  | "ollama"
  | "openai_compatible";

export type LLMJudgeIntegrationConfig = {
  endpoint?: string;
  model: string;
  organization?: string;
  openaiProject?: string;
  apiVersion?: string;
  deployment?: string;
  googleProject?: string;
  location?: string;
  authMode?: "api_key" | "service_account" | "adc";
  headers?: Record<string, string>;
  catalogProvider?: string;
};

export type LLMJudgeCredentials = {
  apiKey?: string;
  serviceAccountJson?: string;
};

export type LLMJudgeIntegration = {
  id: string;
  projectId: string;
  name: string;
  provider: LLMJudgeProvider;
  config: LLMJudgeIntegrationConfig;
  enabled: boolean;
  isDefault: boolean;
  hasApiKey: boolean;
  hasServiceAccount: boolean;
  createdAt: string;
  updatedAt: string;
};

export type LLMMetricEvaluationStatus =
  | "queued"
  | "running"
  | "completed"
  | "partially_completed"
  | "failed"
  | "cancelled";

export type LLMMetricEvaluationItem = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  metrics: Array<{
    metric: string;
    score: number;
    passed: boolean;
    detail?: string;
    labels?: Record<string, string>;
    details?: Record<string, unknown>;
  }>;
  error?: string;
};

export type LLMMetricEvaluationRun = {
  id: string;
  projectId: string;
  integrationId: string;
  provider: LLMJudgeProvider;
  model: string;
  level: "span" | "trace" | "session";
  metrics: string[];
  status: LLMMetricEvaluationStatus;
  totalItems: number;
  completedItems: number;
  failedItems: number;
  estimatedCostUsd: number;
  actualCostUsd: number;
  promptTokens: number;
  completionTokens: number;
  items: LLMMetricEvaluationItem[];
  createdAt: string;
  updatedAt: string;
};

export type LLMMetricCostEstimate = {
  estimateId: string;
  integrationId: string;
  model: string;
  calls: number;
  estimatedPromptTokens: number;
  estimatedCompletionTokens: number;
  estimatedCostUsd: number;
  requestHash: string;
  expiresAt: string;
};
