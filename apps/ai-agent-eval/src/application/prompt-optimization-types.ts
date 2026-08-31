import type { DatasetExample } from "../domain/evaluation";
import type {
  GepaConfig,
  Miprov2Config,
  PromptOptimizationAlgorithm,
  PromptOptimizationLegacyMetric,
  PromptOptimizationMetricsConfig,
  PromptOptimizationRunConfig,
  PromptOptimizationTarget,
} from "../domain/prompt-optimization";
import type { PromptOptimizationLlmTarget } from "./prompt-optimization-llm";

export type { PromptOptimizationAlgorithm } from "../domain/prompt-optimization";

/** @deprecated Prefer metrics + metricPacks. */
export type PromptOptimizationMetric = PromptOptimizationLegacyMetric;

export type PromptChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type PromptOptimizationMetricParams = {
  caseSensitive?: boolean;
  jsonSchema?: string;
  taskIntroduction?: string;
  evaluationCriteria?: string;
  referenceKey?: string;
};

export type PromptOptimizationProgressEvent =
  | { type: "log"; level: "info" | "warn" | "error"; message: string }
  | {
      type: "trial";
      candidateId: string;
      score: number;
      accepted: boolean;
      bestId: string;
      bestScore: number;
      prompt: Record<string, unknown>;
      iteration: number;
      totalIterations: number;
      percent: number;
      metric: string;
    };

export type RunPromptOptimizationInput = {
  projectId: string;
  label?: string;
  algorithm: PromptOptimizationAlgorithm;
  promptTemplate?: string;
  messages?: PromptChatMessage[];
  examples: DatasetExample[];
  /** @deprecated Prefer `gepa.iterations` / `miprov2.numTrials`. */
  iterations?: number;
  maxExamples?: number;
  /** @deprecated Prefer `metrics` + `metricPacks`. */
  metric?: PromptOptimizationLegacyMetric;
  metricParams?: PromptOptimizationMetricParams;
  metrics?: PromptOptimizationMetricsConfig | null;
  metricPacks?: string[];
  target?: PromptOptimizationTarget | null;
  gepa?: Partial<GepaConfig> | null;
  miprov2?: Partial<Miprov2Config> | null;
  runConfig?: Partial<PromptOptimizationRunConfig> | null;
  llm?: PromptOptimizationLlmTarget | null;
  useEvalAgent?: boolean;
  engine?: "legacy" | "sdk";
  onProgress?: (event: PromptOptimizationProgressEvent) => void | Promise<void>;
};
