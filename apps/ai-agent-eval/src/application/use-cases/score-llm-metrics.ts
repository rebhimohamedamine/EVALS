import type { LLMJudgeClient } from "../../domain/ports/llm-judge.port";
import type { AdaptiveMetricPromptPort } from "../../domain/ports/adaptive-metric-prompt.port";
import {
  PASS_THRESHOLD,
  type EvalSessionEvidence,
  type EvalTraceEvidence,
  type MetricCategory,
  type MetricDetailValue,
  type MetricResult,
} from "../../domain/evaluation";
import { newInteractionId, type InteractionEnv } from "../../domain/interaction";
import type {
  AdaptiveMetricFewShotExample,
  EvaluationMethod,
} from "../../domain/adaptive-metric";
import { getRubric } from "../../rubrics";
import { buildJudgePrompt } from "../../rubrics/llm-judge-prompt-builder";
import { buildGEvalPrompt } from "../../rubrics/g-eval-prompt-builder";

const G_EVAL_TOP_LOGPROBS = 20;

type JudgeCategory = Extract<MetricCategory, "span" | "trace" | "session">;

type TranscriptMessage = {
  role: string;
  content: string;
};

type MetricJudgeExample = {
  id: string;
  input?: string;
  context?: string | null;
  goldenOutput?: string;
};

type ScoreLlmMetricsParams = {
  metrics: MetricResult[];
  judgeClient?: LLMJudgeClient;
  example?: MetricJudgeExample;
  goldenOutput: string;
  agentOutput: string;
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
  transcript?: TranscriptMessage[];
  projectId?: string;
  adaptiveMetricStore?: AdaptiveMetricPromptPort;
  promptOverrides?: {
    systemPrompt?: string;
    criteriaByMetric?: Record<string, string>;
    rubricVersion?: string;
    evaluationMethod?: EvaluationMethod;
    evaluationStepsByMetric?: Record<string, string[]>;
    fewShotExamples?: readonly AdaptiveMetricFewShotExample[];
  };
};

export const JUDGE_REQUIRED_DETAIL = "Metric requires LLM judge execution";

const LLM_JUDGED_METRICS: Record<JudgeCategory, ReadonlySet<string>> = {
  span: new Set([
    "faithfulness",
    "relevance",
    "instruction_adherence",
    "reasoning_quality",
    "context_precision",
    "context_recall",
  ]),
  trace: new Set([
    "agentic_planning_quality",
    "goal_completion",
    "trajectory_quality",
    "answer_correctness",
    "final_answer_faithfulness",
  ]),
  session: new Set([
    "session_satisfaction_proxy",
    "consistency",
    "context_retention",
    "user_correction_recovery",
  ]),
};

const RUBRIC_TASK_TYPE: Record<JudgeCategory, string> = {
  span: "span_evaluation",
  trace: "trace_evaluation",
  session: "session_evaluation",
};

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function metricNeedsJudge(metric: MetricResult): metric is MetricResult & {
  category: JudgeCategory;
} {
  if (
    metric.category !== "span" &&
    metric.category !== "trace" &&
    metric.category !== "session"
  ) {
    return false;
  }
  return (
    metric.detail === JUDGE_REQUIRED_DETAIL &&
    LLM_JUDGED_METRICS[metric.category].has(metric.metric)
  );
}

function hasUnresolvedJudgeState(metric: MetricResult): boolean {
  return (
    metricNeedsJudge(metric) ||
    metric.detail?.startsWith("LLM judge failed:") === true ||
    metric.detail === "LLM judge did not return this metric"
  );
}

function safeString(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function arrayFromMetadata(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map(safeString).filter(Boolean);
  }
  if (typeof value === "string" && value.trim()) {
    return [value.trim()];
  }
  return [];
}

function buildPayload(params: {
  category: JudgeCategory;
  example?: ScoreLlmMetricsParams["example"];
  goldenOutput: string;
  agentOutput: string;
  trace?: EvalTraceEvidence;
  session?: EvalSessionEvidence;
  transcript?: TranscriptMessage[];
}): Record<string, unknown> {
  const { category, example, goldenOutput, agentOutput, trace, session } =
    params;
  const spans = trace?.spans ?? [];
  const userMessage =
    example?.input ??
    safeString(trace?.metadata?.["user_message"] ?? session?.metadata?.["user_message"]);
  const context =
    example?.context ??
    safeString(trace?.metadata?.["context"] ?? session?.metadata?.["context"]);
  const finalOutput = trace?.finalOutput ?? agentOutput;
  const expectedOutput = trace?.expectedOutput ?? goldenOutput;

  if (category === "span") {
    return {
      user_message: userMessage,
      assistant_message: finalOutput,
      expected_output: expectedOutput,
      context_used: [
        ...arrayFromMetadata(context),
        ...arrayFromMetadata(trace?.metadata?.["context_used"]),
      ],
      schema: safeString(trace?.metadata?.["schema"]),
      tool_calls: spans
        .filter((span) => span.toolName || span.expectedToolName)
        .map((span) => ({
          tool_name: span.toolName ?? span.name,
          arguments: span.toolArguments,
          expected_tool_name: span.expectedToolName,
          expected_arguments: span.expectedToolArguments,
          result_summary: span.output,
          error: span.error,
        })),
    };
  }

  if (category === "trace") {
    return {
      user_message: userMessage,
      assistant_message: finalOutput,
      expected_output: expectedOutput,
      tool_call_sequence: spans
        .map((span) => span.toolName ?? span.name)
        .filter(Boolean),
      reasoning_chain: arrayFromMetadata(trace?.metadata?.["reasoning_chain"]),
      failure_mode: trace?.failureMode ?? "none",
      execution_steps: spans.map((span) => ({
        name: span.name,
        component: span.component,
        input: span.input,
        output: span.output,
        tool_name: span.toolName,
        tool_arguments: span.toolArguments,
        error: span.error,
      })),
    };
  }

  const transcript =
    params.transcript && params.transcript.length > 0
      ? params.transcript
      : (session?.traces ?? []).flatMap((sessionTrace) => {
          const traceUserMessage = safeString(
            sessionTrace.metadata?.["user_message"],
          );
          return [
            ...(traceUserMessage
              ? [{ role: "user", content: traceUserMessage }]
              : []),
            ...(sessionTrace.finalOutput
              ? [{ role: "assistant", content: sessionTrace.finalOutput }]
              : []),
          ];
        });

  return {
    conversation_history:
      transcript.length > 0
        ? transcript
        : [
            { role: "user", content: userMessage },
            { role: "assistant", content: finalOutput },
          ],
    user_message: userMessage,
    assistant_message: finalOutput,
    expected_output: expectedOutput,
    prior_corrections:
      (session?.userCorrections ?? 0) > 0
        ? [`${session?.userCorrections} user correction(s)`]
        : [],
    goal: session?.metadata?.["conversationGoal"],
    trajectory_summary: session?.metadata?.["trajectory"],
    state_transitions: session?.metadata?.["stateTransitions"],
    traces: session?.traces ?? [],
  };
}

function makeJudgeResult(params: {
  source: MetricResult;
  score: number;
  label?: string | null;
  reason?: string | null;
  model: string;
  overallConfidence: number | null;
  details?: Record<string, MetricDetailValue>;
  rubricVersion: string;
}): MetricResult {
  const score = clamp01(params.score);
  return {
    ...params.source,
    score,
    passed: score >= PASS_THRESHOLD,
    detail: params.reason ?? params.label ?? "LLM judge score",
    labels: {
      ...(params.source.labels ?? {}),
      judge_model: params.model,
      ...(params.label ? { judge_label: params.label } : {}),
      ...(params.overallConfidence === null
        ? {}
        : { judge_confidence: String(params.overallConfidence) }),
      rubric_version: params.rubricVersion,
    },
    details: params.details,
  };
}

function withJudgeFailure(metric: MetricResult, err: unknown): MetricResult {
  const message = err instanceof Error ? err.message : String(err);
  return {
    ...metric,
    detail: `LLM judge failed: ${message}`,
  };
}

type DispatchGroup = {
  metricNames: string[];
  prompt: { system: string; user: string };
  topLogprobs?: number;
};

function withRequestedMetricsSuffix(
  built: { system: string; user: string },
  metricNames: string[],
): { system: string; user: string } {
  return {
    ...built,
    user: `${built.user}\n\nRequested metrics for this run: ${metricNames.join(", ")}.\nReturn exactly these metrics and no others.`,
  };
}

export async function scoreLlmJudgedMetrics(
  params: ScoreLlmMetricsParams,
): Promise<MetricResult[]> {
  const { metrics, judgeClient } = params;
  if (!metrics.some(metricNeedsJudge)) return metrics;
  if (!judgeClient) return metrics.filter((metric) => !metricNeedsJudge(metric));

  let nextMetrics = [...metrics];

  for (const category of ["span", "trace", "session"] as const) {
    const candidates = nextMetrics.filter(
      (metric) => metric.category === category && metricNeedsJudge(metric),
    );
    if (candidates.length === 0) continue;

    const rubric = getRubric(RUBRIC_TASK_TYPE[category]);
    if (!rubric) continue;

    const candidateNames = new Set<string>(
      candidates.map((metric) => metric.metric),
    );
    const payload = buildPayload({ ...params, category });
    const metricNameList = Array.from(candidateNames);
    const createdAt = new Date();
    const interactionId = newInteractionId();
    const domainInteraction = {
      id: interactionId,
      timestamp: createdAt,
      tenantId: null,
      app: "ai-agent-eval",
      env: (process.env["NODE_ENV"] === "production" ? "prod" : "dev") as InteractionEnv,
      agentName: "inline-eval",
      agentVersion: "inline",
      modelName: "unknown",
      modelVersion: null,
      sessionId: params.session?.sessionId ?? null,
      turnIndex: null,
      taskType: RUBRIC_TASK_TYPE[category],
      payload,
    };

    let rubricVersion = rubric.version;
    let versionIdsByMetric: Record<string, string> = {};
    let groups: DispatchGroup[];

    if (params.promptOverrides) {
      const method = params.promptOverrides.evaluationMethod ?? "rubric";
      const built =
        method === "g_eval"
          ? buildGEvalPrompt({
              level: category,
              payload,
              metricNames: metricNameList,
              evaluationStepsByMetric: params.promptOverrides.evaluationStepsByMetric ?? {},
              systemPrompt: params.promptOverrides.systemPrompt,
            })
          : buildJudgePrompt({
              level: category,
              payload,
              metricNames: metricNameList,
              criteriaByMetric: params.promptOverrides.criteriaByMetric,
              systemPrompt: params.promptOverrides.systemPrompt,
              fewShotExamples: params.promptOverrides.fewShotExamples,
            });
      groups = [
        {
          metricNames: metricNameList,
          prompt: withRequestedMetricsSuffix(built, metricNameList),
          topLogprobs: method === "g_eval" ? G_EVAL_TOP_LOGPROBS : undefined,
        },
      ];
      rubricVersion = params.promptOverrides.rubricVersion ?? "draft";
    } else if (params.projectId && params.adaptiveMetricStore) {
      const overrides = await params.adaptiveMetricStore.resolvePromptOverrides(
        params.projectId,
        metricNameList,
      );
      versionIdsByMetric = overrides.versionIdsByMetric;
      rubricVersion = Object.values(versionIdsByMetric)[0] ?? rubric.version;

      const rubricNames = metricNameList.filter(
        (name) => (overrides.evaluationMethodByMetric[name] ?? "rubric") === "rubric",
      );
      const gEvalNames = metricNameList.filter(
        (name) => overrides.evaluationMethodByMetric[name] === "g_eval",
      );

      groups = [];
      if (rubricNames.length > 0) {
        const fewShotExamples = rubricNames.flatMap(
          (name) => overrides.fewShotExamplesByMetric[name] ?? [],
        );
        const built = buildJudgePrompt({
          level: category,
          payload,
          metricNames: rubricNames,
          criteriaByMetric: overrides.criteriaByMetric,
          systemPrompt: overrides.systemPrompt,
          fewShotExamples,
        });
        groups.push({
          metricNames: rubricNames,
          prompt: withRequestedMetricsSuffix(built, rubricNames),
        });
      }
      if (gEvalNames.length > 0) {
        const built = buildGEvalPrompt({
          level: category,
          payload,
          metricNames: gEvalNames,
          evaluationStepsByMetric: overrides.evaluationStepsByMetric,
          systemPrompt: overrides.systemPrompt,
        });
        groups.push({
          metricNames: gEvalNames,
          prompt: withRequestedMetricsSuffix(built, gEvalNames),
          topLogprobs: G_EVAL_TOP_LOGPROBS,
        });
      }
    } else {
      const basePrompt = rubric.buildPrompt(domainInteraction);
      groups = [
        {
          metricNames: metricNameList,
          prompt: withRequestedMetricsSuffix(basePrompt, metricNameList),
        },
      ];
    }

    for (const group of groups) {
      const groupCandidateNames = new Set(group.metricNames);
      const selectedRubric = {
        ...rubric,
        metrics: rubric.metrics.filter((metric) => groupCandidateNames.has(metric.name)),
      };

      try {
        const response = await judgeClient.judge({
          rubric: selectedRubric,
          interaction: {
            id: interactionId,
            task_type: RUBRIC_TASK_TYPE[category],
            env: domainInteraction.env,
            app: domainInteraction.app,
            agent_name: domainInteraction.agentName,
            agent_version: domainInteraction.agentVersion,
            model_name: domainInteraction.modelName,
            model_version: domainInteraction.modelVersion,
            payload,
            created_at: createdAt,
          },
          prompt: group.prompt,
          topLogprobs: group.topLogprobs,
        });

        const judgedByMetric = new Map(
          response.metrics
            .filter((metric) => groupCandidateNames.has(metric.metricName))
            .map((metric) => [metric.metricName, metric] as const),
        );

        nextMetrics = nextMetrics.map((metric) => {
          if (metric.category !== category || !groupCandidateNames.has(metric.metric)) {
            return metric;
          }
          const judged = judgedByMetric.get(metric.metric);
          if (!judged) {
            return {
              ...metric,
              detail: "LLM judge did not return this metric",
            };
          }
          return makeJudgeResult({
            source: metric,
            score: judged.score,
            label: judged.label,
            reason: judged.reason,
            model: response.model,
            overallConfidence: response.overallConfidence,
            details: judged.details,
            rubricVersion: versionIdsByMetric[metric.metric] ?? rubricVersion,
          });
        });
      } catch (err) {
        nextMetrics = nextMetrics.map((metric) =>
          metric.category === category && groupCandidateNames.has(metric.metric)
            ? withJudgeFailure(metric, err)
            : metric,
        );
      }
    }
  }

  return nextMetrics.filter((metric) => !hasUnresolvedJudgeState(metric));
}
