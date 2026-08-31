import {
  GEPA,
  MIPROv2,
  Prompt,
  PromptOptimizer,
  type RunnerStatusEvent,
} from "@evals/tracing-sdk/eval/prompt-optimizer";
import type {
  CreatePromptOptimizationReportInput,
  PromptOptimizationTarget,
} from "../domain/prompt-optimization";
import {
  resolveGepaConfig,
  resolveMiprov2Config,
} from "../domain/prompt-optimization";
import { promptOptimizationRunConfigSchema } from "../domain/prompt-optimization";
import type { AgentExecutorPort } from "../domain/ports/agent-executor.port";
import type { CaseMetricScorer } from "./case-metric-scorer";
import type {
  PromptChatMessage,
  PromptOptimizationProgressEvent,
  RunPromptOptimizationInput,
} from "./prompt-optimization-types";
import {
  createLocalMetrics,
  createModelCallback,
  createOptimizerModel,
  examplesToGoldens,
} from "./prompt-optimization-sdk-adapters";

export type RunPromptOptimizationSdkDeps = {
  agentExecutor?: AgentExecutorPort;
  caseMetricScorer?: CaseMetricScorer;
};

function buildStudioPrompt(input: RunPromptOptimizationInput): Prompt {
  if (input.messages && input.messages.length > 0) {
    const messages = input.messages.filter(
      (message) => message.content.trim().length > 0,
    );
    if (messages.length === 0) {
      throw new Error("Provide a prompt template or chat messages.");
    }
    if (messages.length === 1 && messages[0]!.role === "user") {
      return new Prompt({ textTemplate: messages[0]!.content });
    }
    return new Prompt({
      messagesTemplate: messages.map((message) => ({
        role: message.role,
        content: message.content,
      })),
    });
  }

  const template = input.promptTemplate?.trim();
  if (!template) {
    throw new Error("Provide a prompt template or chat messages.");
  }
  return new Prompt({ textTemplate: template });
}

function resolveTarget(
  input: RunPromptOptimizationInput,
): PromptOptimizationTarget {
  if (input.target) return input.target;
  if (input.llm) return { type: "llm_integration", id: "resolved" };
  if (input.useEvalAgent) return { type: "eval_agent" };
  return { type: "llm_integration" };
}

function mapStatusToProgress(
  event: RunnerStatusEvent,
  totalSteps: number,
): PromptOptimizationProgressEvent | null {
  if (event.type === "progress") {
    return {
      type: "log",
      level: "info",
      message: `${event.algorithm}: ${event.detail} (${event.stepIndex}/${event.totalSteps})`,
    };
  }
  if (event.type === "phase") {
    return {
      type: "log",
      level: "info",
      message: event.message
        ? `${event.algorithm} · ${event.phase}: ${event.message}`
        : `${event.algorithm} · ${event.phase}`,
    };
  }
  if (event.type === "accepted") {
    return {
      type: "log",
      level: "info",
      message: `Accepted ${event.afterId} (Δ=${event.delta.toFixed(4)})`,
    };
  }
  if (event.type === "skipped") {
    return {
      type: "log",
      level: "info",
      message: `Skipped ${event.candidateId}: ${event.reason}`,
    };
  }
  if (event.type === "rejected") {
    return {
      type: "log",
      level: "info",
      message: `Rejected ${event.candidateId} vs ${event.bestId} (Δ=${event.delta.toFixed(4)})`,
    };
  }
  if (event.type === "score") {
    return {
      type: "trial",
      candidateId: event.candidateId,
      score: event.aggregate,
      accepted: false,
      bestId: event.candidateId,
      bestScore: event.aggregate,
      prompt: {},
      iteration: 0,
      totalIterations: totalSteps,
      percent: 0,
      metric: "sdk",
    };
  }
  if (event.type === "done") {
    return {
      type: "log",
      level: "info",
      message: `Done · best=${event.bestId} score=${event.bestScore.toFixed(4)}`,
    };
  }
  if (event.type === "error") {
    return {
      type: "log",
      level: "error",
      message: event.message,
    };
  }
  if (event.type === "start") {
    return {
      type: "log",
      level: "info",
      message: `Starting ${event.algorithm} · optimizationId=${event.optimizationId}`,
    };
  }
  return null;
}

/**
 * DeepEval-faithful GEPA/MIPROv2 via tracing-sdk PromptOptimizer.
 * Generation: AgentExecutorPort (connector/agentUrl) or LLM/eval-agent.
 * Scoring: CaseMetricScorer (metrics/packs) or legacy local fallbacks.
 * Rewrite/propose: LLM judge integration or EVAL_AGENT_URL.
 */
export async function runPromptOptimizationSdk(
  input: RunPromptOptimizationInput,
  deps: RunPromptOptimizationSdkDeps = {},
): Promise<CreatePromptOptimizationReportInput> {
  const maxExamples = Math.max(1, Math.min(input.maxExamples ?? 12, 50));
  const examples = input.examples
    .filter((example) => example.input.trim().length > 0)
    .slice(0, maxExamples);

  if (examples.length === 0) {
    throw new Error("Dataset has no usable examples with input text.");
  }
  if (examples.length < 2 && input.algorithm === "GEPA") {
    throw new Error("GEPA requires at least 2 goldens.");
  }

  const target = resolveTarget(input);
  const gepa = resolveGepaConfig({
    gepa: input.gepa,
    iterations: input.iterations,
  });
  const miprov2 = resolveMiprov2Config({
    miprov2: input.miprov2,
    iterations: input.iterations,
  });
  const runConfig = promptOptimizationRunConfigSchema.parse(
    input.runConfig ?? {},
  );

  const examplesById = new Map(
    examples.map((example) => [String(example.id), example] as const),
  );

  const adapterDeps = {
    agentExecutor: deps.agentExecutor,
    caseMetricScorer: deps.caseMetricScorer,
    llm: input.llm,
    useEvalAgent: Boolean(input.useEvalAgent),
    target,
    examplesById,
    metrics: input.metrics,
    metricPacks: input.metricPacks,
    legacyMetric: input.metric,
    metricParams: input.metricParams,
  };

  const needsOptimizerLlm = Boolean(input.llm) || Boolean(input.useEvalAgent);
  if (!needsOptimizerLlm) {
    throw new Error(
      "SDK engine requires an LLM judge integration or EVAL_AGENT_URL for rewrite/propose (optimizerModel).",
    );
  }

  if (
    (target.type === "connector" || target.type === "agentUrl") &&
    !deps.agentExecutor
  ) {
    throw new Error(
      "AgentExecutorPort is required for connector/agentUrl targets under the SDK engine.",
    );
  }

  const algorithm =
    input.algorithm === "MIPROv2"
      ? new MIPROv2({
          numCandidates: miprov2.numCandidates,
          numTrials: miprov2.numTrials,
          minibatchSize: miprov2.minibatchSize,
          minibatchFullEvalSteps: miprov2.minibatchFullEvalSteps,
          maxBootstrappedDemos: miprov2.maxBootstrappedDemos,
          maxLabeledDemos: miprov2.maxLabeledDemos,
          numDemonstrationSets: miprov2.numDemonstrationSets,
          seed: miprov2.seed,
          searchStrategy: miprov2.searchStrategy,
          epsilon: miprov2.epsilon,
        })
      : new GEPA({
          iterations: gepa.iterations,
          paretoSize: gepa.paretoSize,
          minibatchSize: gepa.minibatchSize,
          patience: gepa.patience,
          seed: gepa.seed,
          tieBreaker: gepa.tieBreaker,
        });

  const totalSteps =
    input.algorithm === "MIPROv2" ? miprov2.numTrials : gepa.iterations;

  await input.onProgress?.({
    type: "log",
    level: "info",
    message: `Starting ${input.algorithm} · engine=sdk · target=${target.type} · ${examples.length} examples · concurrency=${runConfig.maxConcurrent}`,
  });

  const optimizer = new PromptOptimizer({
    goldens: examplesToGoldens(examples),
    localMetrics: createLocalMetrics(adapterDeps),
    modelCallback: createModelCallback(adapterDeps),
    optimizerModel: createOptimizerModel({
      llm: input.llm,
      useEvalAgent: Boolean(input.useEvalAgent),
    }),
    algorithm,
    displayConfig: {
      statusCallback: (event) => {
        const mapped = mapStatusToProgress(event, totalSteps);
        if (mapped) void input.onProgress?.(mapped);
      },
    },
    asyncConfig: { maxConcurrent: runConfig.maxConcurrent },
    budget: {
      maxGenerationCalls: runConfig.maxGenerationCalls,
      maxRewriteCalls: runConfig.maxRewriteCalls,
    },
    evalConfig: { useBackend: false },
  });

  const { report } = await optimizer.optimizeWithReport(
    buildStudioPrompt(input),
  );

  if (report.usage) {
    await input.onProgress?.({
      type: "log",
      level: "info",
      message: `Usage · generations=${report.usage.generationCalls} rewrites=${report.usage.rewriteCalls} chars≈${report.usage.charsIn + report.usage.charsOut}`,
    });
  }

  return {
    projectId: input.projectId,
    label: input.label,
    optimizationId: report.optimizationId,
    algorithm: report.algorithm,
    bestId: report.bestId,
    acceptedIterations: report.acceptedIterations,
    parents: report.parents,
    scores: report.scores,
    paretoScores: report.paretoScores,
    prompts: report.prompts as CreatePromptOptimizationReportInput["prompts"],
    target,
    gepa: input.algorithm === "GEPA" ? gepa : undefined,
    miprov2: input.algorithm === "MIPROv2" ? miprov2 : undefined,
    metricPacks: input.metricPacks,
    metricsConfig: input.metrics ?? undefined,
    engine: "sdk",
    runConfig,
    usage: report.usage,
  };
}

/** Exported for tests — builds the SDK Prompt from studio fields. */
export function studioPromptForTests(input: {
  promptTemplate?: string;
  messages?: PromptChatMessage[];
}): Prompt {
  return buildStudioPrompt(input as RunPromptOptimizationInput);
}

/** Canonical entry — Phase 3 deleted the legacy hill-climber. */
export const runPromptOptimization = runPromptOptimizationSdk;
