import process from "node:process";
import type { DatasetId } from "../domain/evaluation";
import type {
  PromptOptimizationTarget,
  StoredPromptOptimizationReport,
} from "../domain/prompt-optimization";
import type { AgentExecutorPort } from "../domain/ports/agent-executor.port";
import type { CaseMetricScorer } from "./case-metric-scorer";
import type { PromptOptimizationStore } from "./prompt-optimization-store";
import type { GetDatasetUseCase } from "./use-cases/get-dataset.use-case";
import type { PushPromptUseCase } from "./use-cases/push-prompt.use-case";
import type { LLMJudgeIntegrationStore } from "../infrastructure/persistence/llm-judge-integration.store";
import { resolvePromptOptimizationEngine } from "./prompt-optimization-engine";
import {
  runPromptOptimizationSdk,
  type RunPromptOptimizationSdkDeps,
} from "./prompt-optimization-sdk-runner";
import type {
  PromptChatMessage,
  PromptOptimizationMetricParams,
  PromptOptimizationProgressEvent,
} from "./prompt-optimization-types";
import type {
  GepaConfig,
  Miprov2Config,
  PromptOptimizationAlgorithm,
  PromptOptimizationLegacyMetric,
  PromptOptimizationMetricsConfig,
  PromptOptimizationRunConfig,
} from "../domain/prompt-optimization";

export type PromptOptimizationStudioRunRequest = {
  projectId: string;
  datasetId: string;
  promptTemplate?: string;
  messages?: PromptChatMessage[];
  algorithm: PromptOptimizationAlgorithm;
  label?: string;
  iterations?: number;
  maxExamples?: number;
  metric?: PromptOptimizationLegacyMetric;
  metricParams?: PromptOptimizationMetricParams;
  metrics?: PromptOptimizationMetricsConfig;
  metricPacks?: string[];
  target?: PromptOptimizationTarget;
  gepa?: Partial<GepaConfig>;
  miprov2?: Partial<Miprov2Config>;
  runConfig?: Partial<PromptOptimizationRunConfig>;
  engine?: "legacy" | "sdk";
  integrationId?: string;
  saveToPromptStudio?: boolean;
  promptId?: string;
};

export type PromptOptimizationStudioRunDeps = {
  store: PromptOptimizationStore;
  getDataset: GetDatasetUseCase;
  llmJudgeIntegrationStore: LLMJudgeIntegrationStore;
  pushPrompt?: PushPromptUseCase;
  agentExecutor?: AgentExecutorPort;
  caseMetricScorer?: CaseMetricScorer;
};

export type PromptOptimizationStudioRunResult = {
  report: StoredPromptOptimizationReport;
  promptStudio: { promptId: string; version: number } | null;
};

function resolveRunTarget(
  body: PromptOptimizationStudioRunRequest,
): PromptOptimizationTarget {
  if (body.target) return body.target;
  if (body.integrationId) {
    return { type: "llm_integration", id: body.integrationId };
  }
  if (process.env.EVAL_AGENT_URL?.trim()) {
    return { type: "eval_agent" };
  }
  return { type: "llm_integration" };
}

async function resolveLlm(
  store: LLMJudgeIntegrationStore,
  projectId: string,
  integrationId?: string,
) {
  const row = integrationId
    ? await store.getStored(integrationId)
    : await store.defaultForProject(projectId);
  if (!row || !row.enabled) {
    throw new Error("No enabled LLM judge integration is configured.");
  }
  return {
    provider: row.provider,
    config: row.config,
    credentials: await store.credentials(row.id),
  };
}

/**
 * Full Prompt Studio orchestration: load dataset → resolve LLM → SDK optimize →
 * persist report → optional Prompt Studio push.
 */
export async function executePromptOptimizationStudioRun(
  deps: PromptOptimizationStudioRunDeps,
  body: PromptOptimizationStudioRunRequest,
  onProgress?: (
    event:
      | PromptOptimizationProgressEvent
      | { type: "log"; level: "info" | "warn"; message: string },
  ) => void,
): Promise<PromptOptimizationStudioRunResult> {
  const engine = resolvePromptOptimizationEngine(body.engine);
  if (engine === "legacy") {
    onProgress?.({
      type: "log",
      level: "warn",
      message:
        "engine=legacy was removed in Phase 3 — running the SDK GEPA/MIPROv2 engine instead.",
    });
  }

  const { dataset, examples } = await deps.getDataset.execute(
    body.datasetId as DatasetId,
  );
  if (dataset.projectId && dataset.projectId !== body.projectId) {
    throw new Error("Dataset does not belong to this project.");
  }

  const target = resolveRunTarget(body);

  let llm = null as Awaited<ReturnType<typeof resolveLlm>> | null;
  try {
    const integrationId =
      target.type === "llm_integration"
        ? (target.id ?? body.integrationId)
        : body.integrationId;
    llm = await resolveLlm(
      deps.llmJudgeIntegrationStore,
      body.projectId,
      integrationId,
    );
  } catch {
    llm = null;
  }

  const useEvalAgent =
    target.type === "eval_agent" || Boolean(process.env.EVAL_AGENT_URL?.trim());

  if (!llm && !useEvalAgent) {
    throw new Error(
      "Configure an LLM judge integration for this project (Integrations) or set EVAL_AGENT_URL to run Prompt Studio (needed for rewrite/propose).",
    );
  }

  if (
    (target.type === "connector" || target.type === "agentUrl") &&
    !deps.agentExecutor
  ) {
    throw new Error(
      "AgentExecutorPort is not configured; cannot run connector/agentUrl targets.",
    );
  }

  onProgress?.({
    type: "log",
    level: "info",
    message: `Loaded dataset "${dataset.name}" with ${examples.length} examples`,
  });
  onProgress?.({
    type: "log",
    level: "info",
    message: `Engine=sdk · target=${target.type}`,
  });

  const sdkDeps: RunPromptOptimizationSdkDeps = {
    agentExecutor: deps.agentExecutor,
    caseMetricScorer: deps.caseMetricScorer,
  };

  const created = await runPromptOptimizationSdk(
    {
      projectId: body.projectId,
      label: body.label,
      algorithm: body.algorithm,
      promptTemplate: body.promptTemplate,
      messages: body.messages,
      examples,
      iterations: body.iterations,
      maxExamples: body.maxExamples,
      metric: body.metric,
      metricParams: body.metricParams,
      metrics: body.metrics,
      metricPacks: body.metricPacks,
      target,
      gepa: body.gepa,
      miprov2: body.miprov2,
      runConfig: body.runConfig,
      llm,
      useEvalAgent: !llm && useEvalAgent,
      engine: "sdk",
      onProgress,
    },
    sdkDeps,
  );

  const report = await deps.store.create(created);

  let promptStudio: { promptId: string; version: number } | null = null;
  if (body.saveToPromptStudio !== false && deps.pushPrompt) {
    const bestPrompt = created.prompts[created.bestId] as
      | {
          textTemplate?: string;
          messagesTemplate?: Array<{ role: string; content: string }>;
        }
      | undefined;
    const template =
      typeof bestPrompt?.textTemplate === "string"
        ? bestPrompt.textTemplate
        : bestPrompt?.messagesTemplate
          ? bestPrompt.messagesTemplate
              .map((message) => `${message.role}: ${message.content}`)
              .join("\n\n")
          : (body.promptTemplate ??
            body.messages
              ?.map((message) => `${message.role}: ${message.content}`)
              .join("\n\n") ??
            "");
    const promptId = body.promptId?.trim() || `studio-${body.projectId}`;
    const pushed = await deps.pushPrompt.execute({
      promptId,
      alias: body.label?.trim() || promptId,
      description: `Optimized via ${created.algorithm} in Prompt Studio`,
      template,
      author: "prompt-studio",
      label: "best",
      variables: [{ name: "input", type: "string", required: true }],
    });
    promptStudio = { promptId, version: pushed.version };
  }

  return { report, promptStudio };
}
