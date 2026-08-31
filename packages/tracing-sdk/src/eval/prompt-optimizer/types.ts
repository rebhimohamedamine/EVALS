import type {
  BuiltInMetricsConfig,
  CustomMetric,
  InlineOutput,
  MetricScore,
} from "../types";
import type { EvalDataset, Golden } from "../eval-dataset";
import type { Prompt } from "./prompt";
import type { Random } from "./random";
import type { Scorer } from "./scorer";
import type { Rewriter } from "./rewriter";

export type { Golden };

/** A `Golden` for prompt optimization — `id` is optional and auto-assigned when omitted. */
export type PromptOptimizerGolden = Omit<Golden, "id"> & { id?: string };

export interface Metric {
  name: string;
  score(args: {
    input: string;
    expected?: string;
    actual: string;
  }): Promise<number>;
}

export type ModelCallback = (prompt: Prompt, golden: Golden) => Promise<string>;

export interface OptimizerModel {
  generate(text: string): Promise<string>;
}

export type ScorerDiagnosis = {
  failures: string;
  successes: string;
  analysis: string;
  results: string[];
};

export type RunnerStatusEvent =
  | {
      type: "start";
      algorithm: string;
      optimizationId: string;
    }
  | {
      type: "phase";
      algorithm: string;
      phase: string;
      message?: string;
    }
  | {
      type: "progress";
      algorithm: string;
      stepIndex: number;
      totalSteps: number;
      detail: string;
    }
  | {
      type: "score";
      candidateId: string;
      aggregate: number;
    }
  | {
      type: "accepted";
      beforeId: string;
      afterId: string;
      delta: number;
    }
  | {
      type: "skipped";
      candidateId: string;
      reason: string;
    }
  | {
      type: "tie";
      candidateId: string;
      score: number;
      detail?: string;
    }
  | {
      type: "rejected";
      candidateId: string;
      bestId: string;
      delta: number;
    }
  | {
      type: "error";
      message: string;
      candidateId?: string;
    }
  | {
      type: "done";
      bestId: string;
      bestScore: number;
    };

export type CandidateEvalScore = {
  goldenId: string;
  goldenIndex: number;
  input: string;
  expectedOutput?: string;
  actualOutput: string;
  scoresByMetric: Record<string, number>;
  aggregate: number;
  metrics: MetricScore[];
};

export type OptimizationUsage = {
  generationCalls: number;
  rewriteCalls: number;
  charsIn: number;
  charsOut: number;
};

export type OptimizationBudget = {
  maxGenerationCalls?: number;
  maxRewriteCalls?: number;
};

export type OptimizationReport = {
  optimizationId: string;
  algorithm: string;
  bestId: string;
  acceptedIterations: Array<{
    iteration: number;
    beforeId: string;
    afterId: string;
    beforeScore: number;
    afterScore: number;
    delta: number;
  }>;
  parents: Record<string, string | null>;
  scores: Record<string, CandidateEvalScore[]>;
  /** DeepEval-shaped archive: candidateId → per-golden aggregates. */
  paretoScores?: Record<string, number[]>;
  prompts: Record<string, ReturnType<Prompt["toJSON"]>>;
  /** Model call accounting for cost UX. */
  usage?: OptimizationUsage;
};

export type AsyncConfig = {
  maxConcurrent?: number;
  throttleMs?: number;
};

export type EvalConfig = {
  baseUrl?: string;
  projectId?: string;
  datasetName?: string;
  agentVersion?: string;
  useBackend?: boolean;
};

export type DisplayConfig = {
  verbose?: boolean;
  statusCallback?: (event: RunnerStatusEvent) => void;
};

export type MutationConfig = Record<string, unknown> & {
  maxChars?: number;
  seed?: number;
};

export type PromptOptimizerOptions = {
  dataset?: EvalDataset;
  goldens?: PromptOptimizerGolden[];
  metrics?: BuiltInMetricsConfig;
  customMetrics?: CustomMetric[];
  localMetrics?: Metric[];
  modelCallback: ModelCallback;
  /** Defaults to a wrapper around `modelCallback` when omitted. */
  optimizerModel?: OptimizerModel;
  /** Defaults to `new GEPA()` when omitted. */
  algorithm?: AlgorithmRunner;
  asyncConfig?: AsyncConfig;
  evalConfig?: EvalConfig;
  displayConfig?: DisplayConfig;
  mutationConfig?: MutationConfig;
  /** Soft budgets — throws BudgetExceededError when exceeded. */
  budget?: OptimizationBudget;
};

export type ScorePromptResult = {
  candidateId: string;
  scores: CandidateEvalScore[];
  aggregate: number;
};

export type AlgorithmExecuteResult = {
  bestPrompt: Prompt;
  report: OptimizationReport;
};

export interface AlgorithmRunner {
  name: string;
  random: Random;
  scorer: Scorer;
  _rewriter: Rewriter;
  statusCallback?: (event: RunnerStatusEvent) => void;
  execute(prompt: Prompt, goldens: Golden[]): Promise<AlgorithmExecuteResult>;
}

export type CandidateInlineOutput = InlineOutput & {
  golden: Golden;
};
