import type {
  DatasetExample,
  EvaluationMetricsConfig,
} from "../domain/evaluation";
import { EMPTY_METRICS_CONFIG } from "../domain/evaluation";
import type {
  PromptOptimizationLegacyMetric,
  PromptOptimizationMetricsConfig,
  PromptOptimizationTarget,
} from "../domain/prompt-optimization";
import type { AgentExecutorPort } from "../domain/ports/agent-executor.port";
import type { CaseMetricScorer } from "./case-metric-scorer";
import {
  completePromptOptimizationChat,
  completePromptOptimizationText,
  completeViaEvalAgent,
  type PromptOptimizationChatMessage,
  type PromptOptimizationLlmTarget,
} from "./prompt-optimization-llm";
import type {
  Golden,
  Metric,
  ModelCallback,
  OptimizerModel,
  Prompt,
} from "@evals/tracing-sdk/eval/prompt-optimizer";

export type SdkAdapterDeps = {
  agentExecutor?: AgentExecutorPort;
  caseMetricScorer?: CaseMetricScorer;
  llm?: PromptOptimizationLlmTarget | null;
  useEvalAgent?: boolean;
  target: PromptOptimizationTarget;
  examplesById: Map<string, DatasetExample>;
  metrics?: PromptOptimizationMetricsConfig | null;
  metricPacks?: string[];
  legacyMetric?: PromptOptimizationLegacyMetric;
  metricParams?: {
    caseSensitive?: boolean;
    jsonSchema?: string;
  };
};

export function examplesToGoldens(examples: DatasetExample[]): Golden[] {
  return examples.map((example) => ({
    id: String(example.id),
    input: example.input,
    groundTruth: example.goldenOutput ?? "",
    context: example.context ?? undefined,
    metadata: example.metadata ?? {},
  }));
}

export function goldenTemplateVars(golden: Golden): Record<string, unknown> {
  const vars: Record<string, unknown> = {
    input: golden.input,
    question: golden.input,
    answer: golden.groundTruth,
    expected: golden.groundTruth,
    expected_output: golden.groundTruth,
    goldenOutput: golden.groundTruth,
    context: golden.context ?? "",
  };
  for (const [key, value] of Object.entries(golden.metadata ?? {})) {
    if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      vars[key] = value;
    }
  }
  return vars;
}

function contextToString(
  context: string | Record<string, unknown> | null | undefined,
): string | null {
  if (context == null || context === "") return null;
  if (typeof context === "string") return context;
  try {
    return JSON.stringify(context);
  } catch {
    return String(context);
  }
}

function agentRef(target: PromptOptimizationTarget): string {
  if (target.type === "connector") {
    const id = target.id?.trim();
    if (!id) throw new Error("target.id is required for connector targets.");
    return id;
  }
  if (target.type === "agentUrl") {
    const url = target.url?.trim();
    if (!url) throw new Error("target.url is required for agentUrl targets.");
    return url;
  }
  throw new Error(
    `target.type=${target.type} is not an agent executor target.`,
  );
}

function promptToChatMessages(prompt: Prompt): PromptOptimizationChatMessage[] {
  if (prompt.messagesTemplate && prompt.messagesTemplate.length > 0) {
    return prompt.messagesTemplate.map((message) => ({
      role:
        message.role === "system" || message.role === "assistant"
          ? message.role
          : "user",
      content: message.content,
    }));
  }
  return [{ role: "user", content: prompt.toText() }];
}

export function createModelCallback(deps: SdkAdapterDeps): ModelCallback {
  return async (prompt, golden) => {
    const rendered = prompt.interpolate(goldenTemplateVars(golden));

    if (deps.target.type === "connector" || deps.target.type === "agentUrl") {
      if (!deps.agentExecutor) {
        throw new Error(
          "AgentExecutorPort is required for connector/agentUrl prompt optimization targets.",
        );
      }
      const example = deps.examplesById.get(golden.id);
      const response = await deps.agentExecutor.executeAgent(
        rendered.toText(),
        contextToString(example?.context ?? golden.context ?? null),
        agentRef(deps.target),
      );
      return response.output;
    }

    if (deps.llm) {
      return completePromptOptimizationChat(
        deps.llm,
        promptToChatMessages(rendered),
      );
    }

    if (deps.useEvalAgent) {
      return completeViaEvalAgent(rendered.toText());
    }

    throw new Error(
      "Configure an LLM judge integration, EVAL_AGENT_URL, or a connector/agentUrl target.",
    );
  };
}

export function createOptimizerModel(deps: {
  llm?: PromptOptimizationLlmTarget | null;
  useEvalAgent?: boolean;
}): OptimizerModel {
  return {
    async generate(text: string) {
      if (deps.llm) {
        return completePromptOptimizationText(deps.llm, text);
      }
      if (deps.useEvalAgent) {
        return completeViaEvalAgent(text);
      }
      throw new Error(
        "Optimizer rewrite/propose requires an LLM judge integration or EVAL_AGENT_URL.",
      );
    },
  };
}

function toEvaluationMetricsConfig(
  partial?: PromptOptimizationMetricsConfig | null,
): EvaluationMetricsConfig {
  return {
    sql: (partial?.sql ?? []) as EvaluationMetricsConfig["sql"],
    chart: (partial?.chart ?? []) as EvaluationMetricsConfig["chart"],
    tool: (partial?.tool ?? []) as EvaluationMetricsConfig["tool"],
    overall: (partial?.overall ?? []) as EvaluationMetricsConfig["overall"],
    span: (partial?.span ?? []) as EvaluationMetricsConfig["span"],
    trace: (partial?.trace ?? []) as EvaluationMetricsConfig["trace"],
    session: (partial?.session ?? []) as EvaluationMetricsConfig["session"],
  };
}

function hasMetricConfig(
  metrics?: PromptOptimizationMetricsConfig | null,
  metricPacks?: string[],
): boolean {
  if (metricPacks && metricPacks.length > 0) return true;
  if (!metrics) return false;
  return (
    (metrics.sql?.length ?? 0) +
      (metrics.chart?.length ?? 0) +
      (metrics.tool?.length ?? 0) +
      (metrics.overall?.length ?? 0) +
      (metrics.span?.length ?? 0) +
      (metrics.trace?.length ?? 0) +
      (metrics.session?.length ?? 0) >
    0
  );
}

function exactMatch(
  expected: string,
  actual: string,
  caseSensitive: boolean,
): number {
  const normalize = (text: string) => {
    const trimmed = text.trim().replace(/\s+/g, " ");
    return caseSensitive ? trimmed : trimmed.toLowerCase();
  };
  return normalize(expected) === normalize(actual) ? 1 : 0;
}

function levenshteinRatio(
  expected: string,
  actual: string,
  caseSensitive: boolean,
): number {
  const normalize = (text: string) => {
    const trimmed = text.trim().replace(/\s+/g, " ");
    return caseSensitive ? trimmed : trimmed.toLowerCase();
  };
  const a = normalize(expected);
  const b = normalize(actual);
  if (a.length === 0 && b.length === 0) return 1;
  const m = a.length;
  const n = b.length;
  const dp: number[] = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i += 1) {
    let prev = dp[0]!;
    dp[0] = i;
    for (let j = 1; j <= n; j += 1) {
      const temp = dp[j]!;
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[j] = Math.min(dp[j]! + 1, dp[j - 1]! + 1, prev + cost);
      prev = temp;
    }
  }
  const distance = dp[n]!;
  return 1 - distance / Math.max(a.length, b.length, 1);
}

function jsonSchemaScore(actual: string, schemaJson?: string): number {
  if (!schemaJson?.trim()) return 0;
  try {
    JSON.parse(actual);
    JSON.parse(schemaJson);
    return 1;
  } catch {
    return 0;
  }
}

export function createLocalMetrics(deps: SdkAdapterDeps): Metric[] {
  if (hasMetricConfig(deps.metrics, deps.metricPacks)) {
    if (!deps.caseMetricScorer) {
      throw new Error(
        "CaseMetricScorer is required when metrics or metricPacks are provided.",
      );
    }
    const scorer = deps.caseMetricScorer;
    const metricsConfig = toEvaluationMetricsConfig(deps.metrics);
    const metricPacks = deps.metricPacks;
    return [
      {
        name: "case_metrics",
        async score({ input, expected, actual }) {
          const example = resolveExample(deps.examplesById, input, expected);
          const result = await scorer.score({
            example,
            goldenOutput: expected ?? example.goldenOutput,
            agentOutput: actual,
            metrics: metricsConfig,
            metricPacks,
          });
          if (result.metrics.length === 0) return 0;
          const sum = result.metrics.reduce((acc, row) => acc + row.score, 0);
          return sum / result.metrics.length;
        },
      },
    ];
  }

  // Default: exact-match pack via CaseMetricScorer when available.
  if (
    deps.caseMetricScorer &&
    (!deps.legacyMetric || deps.legacyMetric === "equals")
  ) {
    const scorer = deps.caseMetricScorer;
    return [
      {
        name: "exact_match",
        async score({ input, expected, actual }) {
          const example = resolveExample(deps.examplesById, input, expected);
          const result = await scorer.score({
            example,
            goldenOutput: expected ?? example.goldenOutput,
            agentOutput: actual,
            metrics: EMPTY_METRICS_CONFIG,
            metricPacks: ["exact-match"],
          });
          const hit = result.metrics.find(
            (row) => row.metric === "exact_match",
          );
          return hit?.score ?? 0;
        },
      },
    ];
  }

  const caseSensitive = Boolean(deps.metricParams?.caseSensitive);
  const legacy = deps.legacyMetric ?? "equals";

  if (legacy === "levenshtein") {
    return [
      {
        name: "levenshtein",
        async score({ expected, actual }) {
          return levenshteinRatio(expected ?? "", actual, caseSensitive);
        },
      },
    ];
  }

  if (legacy === "json_schema") {
    return [
      {
        name: "json_schema",
        async score({ actual }) {
          return jsonSchemaScore(actual, deps.metricParams?.jsonSchema);
        },
      },
    ];
  }

  return [
    {
      name: "equals",
      async score({ expected, actual }) {
        return exactMatch(expected ?? "", actual, caseSensitive);
      },
    },
  ];
}

function resolveExample(
  examplesById: Map<string, DatasetExample>,
  input: string,
  expected?: string,
): DatasetExample {
  for (const example of examplesById.values()) {
    if (example.input === input) return example;
  }
  return syntheticExample(input, expected ?? "");
}

function syntheticExample(input: string, goldenOutput: string): DatasetExample {
  return {
    id: `synthetic-${input.slice(0, 24)}` as DatasetExample["id"],
    datasetId: "synthetic" as DatasetExample["datasetId"],
    versionId: null,
    input,
    output: null,
    context: null,
    goldenOutput,
    metadata: {},
    createdAt: new Date(),
  };
}
