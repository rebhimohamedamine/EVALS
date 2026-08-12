import type { AdaptiveMetricFewShotExample } from "../domain/adaptive-metric";
import {
  criteriaForMetrics,
  LLM_JUDGE_SYSTEM_PROMPT,
  type LlmJudgeMetricLevel,
} from "./llm-judge-seeds";

export type JudgePromptPayload = Record<string, unknown>;

export function formatFewShotExamples(
  examples: readonly AdaptiveMetricFewShotExample[],
  maxExamples = 8,
): string {
  if (examples.length === 0) return "";
  const lines = examples.slice(0, maxExamples).map((example, index) => {
    const parts = [
      `Example ${index + 1}:`,
      `Input: ${example.input}`,
      `Output: ${example.output}`,
      `Score: ${example.score}`,
      `Reason: ${example.reason}`,
    ];
    if (example.verdict) parts.push(`Reviewer verdict: ${example.verdict}`);
    return parts.join("\n");
  });
  return [
    "",
    "## Few-shot calibration examples",
    "Use these human-calibrated examples to align your scoring.",
    ...lines,
    "",
  ].join("\n");
}

const TRACE_INPUT_LIMIT = 500;
const TRACE_ARGUMENT_LIMIT = 500;
const TRACE_OUTPUT_LIMIT = 900;
const TRACE_ERROR_LIMIT = 500;

const DUPLICATIVE_TRACE_STEP = /^(messages|usage|system_prompt|query|final_answer:)/i;

function truncateText(value: unknown, limit: number): string {
  const text = String(value ?? "");
  if (text.length <= limit) return text;
  return `${text.slice(0, limit)}... [truncated ${text.length - limit} chars]`;
}

function compactTraceStepOutput(
  entry: Record<string, unknown>,
  assistantMessage: string,
): string {
  const output = String(entry.output ?? "");
  if (!output) return "";

  const name = String(entry.name ?? "");
  if (DUPLICATIVE_TRACE_STEP.test(name)) {
    return "Output omitted: duplicated telemetry or final-message payload.";
  }

  if (assistantMessage && output.includes(assistantMessage)) {
    return "Output omitted: duplicates assistant output shown above.";
  }

  return truncateText(output, TRACE_OUTPUT_LIMIT);
}

function buildSpanUserBase(payload: JudgePromptPayload): string {
  const userMessage = String(payload.user_message ?? "<empty>");
  const assistantMessage = String(payload.assistant_message ?? "<empty>");
  const expectedOutput = payload.expected_output
    ? String(payload.expected_output)
    : "";
  const toolCalls = Array.isArray(payload.tool_calls) ? payload.tool_calls : [];
  const contextUsed = Array.isArray(payload.context_used)
    ? payload.context_used.map(String)
    : [];
  const schema = payload.schema ? String(payload.schema) : "";

  const toolLines = toolCalls
    .map((tool, index) => {
      const entry = tool as Record<string, unknown>;
      return [
        `${index + 1}. ${String(entry.tool_name ?? "unknown tool")}`,
        `Arguments: ${JSON.stringify(entry.arguments)?.slice(0, 500) ?? "none"}`,
        entry.result_summary
          ? `Result: ${String(entry.result_summary).slice(0, 1500)}`
          : "",
        entry.error ? `Error: ${String(entry.error).slice(0, 500)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  return [
    "Task type: span_evaluation",
    `Metrics: ${String(payload.requested_metrics ?? "see criteria below")}`,
    schema ? `Schema:\n${schema}` : "",
    `Context used: ${contextUsed.join(", ") || "none"}`,
    "",
    `Tool calls:\n${toolLines || "none"}`,
    "",
    "User message:",
    userMessage,
    "",
    "Assistant output:",
    assistantMessage,
    expectedOutput ? `Expected output:\n${expectedOutput}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildTraceUserBase(payload: JudgePromptPayload): string {
  const userMessage = String(payload.user_message ?? "<empty>");
  const assistantMessage = String(payload.assistant_message ?? "<empty>");
  const expectedOutput = payload.expected_output
    ? String(payload.expected_output)
    : "";
  const failureMode = String(payload.failure_mode ?? "none");
  const toolSequence = Array.isArray(payload.tool_call_sequence)
    ? payload.tool_call_sequence.map(String)
    : [];
  const reasoningChain = Array.isArray(payload.reasoning_chain)
    ? payload.reasoning_chain.map(String)
    : [];
  const executionSteps = Array.isArray(payload.execution_steps)
    ? payload.execution_steps
    : [];

  const executionText = executionSteps
    .map((step, index) => {
      const entry = step as Record<string, unknown>;
      const output = compactTraceStepOutput(entry, assistantMessage);
      return [
        `${index + 1}. ${String(entry.tool_name ?? entry.name ?? "step")} (${String(entry.component ?? "unknown")})`,
        entry.input ? `Input: ${truncateText(entry.input, TRACE_INPUT_LIMIT)}` : "",
        entry.tool_arguments !== undefined
          ? `Arguments: ${truncateText(JSON.stringify(entry.tool_arguments), TRACE_ARGUMENT_LIMIT)}`
          : "",
        output ? `Output: ${output}` : "",
        entry.error ? `Error: ${truncateText(entry.error, TRACE_ERROR_LIMIT)}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  return [
    "Task type: trace_evaluation",
    `Metrics: ${String(payload.requested_metrics ?? "see criteria below")}`,
    "",
    "User message:",
    userMessage,
    "",
    "Assistant output:",
    assistantMessage,
    expectedOutput ? `Expected output:\n${expectedOutput}` : "",
    "",
    "Failure mode:",
    failureMode,
    "",
    "Tool call sequence:",
    toolSequence.join(" → "),
    "",
    "Reasoning chain:",
    reasoningChain.join("\n"),
    "",
    "Execution steps:",
    executionText || "none",
  ]
    .filter(Boolean)
    .join("\n");
}

function buildSessionUserBase(payload: JudgePromptPayload): string {
  const history = Array.isArray(payload.conversation_history)
    ? payload.conversation_history
    : [];
  const userMessage = String(payload.user_message ?? "<empty>");
  const assistantMessage = String(payload.assistant_message ?? "<empty>");
  const priorCorrections = Array.isArray(payload.prior_corrections)
    ? payload.prior_corrections.map(String)
    : [];
  const traces = Array.isArray(payload.traces) ? payload.traces : [];

  const historyText = history
    .slice(-20)
    .map((entry) => {
      const message = entry as { role?: string; content?: string };
      return `${message.role ?? "unknown"}: ${String(message.content ?? "").slice(0, 150)}`;
    })
    .join("\n");

  const traceEvidence = traces
    .slice(-10)
    .map((trace, traceIndex) => {
      const entry = trace as Record<string, unknown>;
      const spans = Array.isArray(entry.spans) ? entry.spans : [];
      const steps = spans
        .slice(-12)
        .map((span, spanIndex) => {
          const step = span as Record<string, unknown>;
          return [
            `  ${spanIndex + 1}. ${String(step.toolName ?? step.name ?? "step")}`,
            step.output ? `Output: ${String(step.output).slice(0, 1000)}` : "",
            step.error ? `Error: ${String(step.error).slice(0, 500)}` : "",
          ]
            .filter(Boolean)
            .join("\n     ");
        })
        .join("\n");
      return [
        `Trace ${traceIndex + 1}${entry.traceId ? ` (${String(entry.traceId)})` : ""}`,
        `Failure mode: ${String(entry.failureMode ?? "none")}`,
        entry.finalOutput
          ? `Final output: ${String(entry.finalOutput).slice(0, 1500)}`
          : "",
        steps ? `Execution:\n${steps}` : "",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n\n");

  return [
    "Task type: session_evaluation",
    `Metrics: ${String(payload.requested_metrics ?? "see criteria below")}`,
    "",
    "Recent conversation (up to 20 messages):",
    historyText,
    "",
    `Prior corrections addressed: ${priorCorrections.join(", ") || "none"}`,
    "",
    "Current user message:",
    userMessage,
    "",
    "Current assistant output:",
    assistantMessage,
    "",
    "Trace evidence:",
    traceEvidence || "none",
  ]
    .filter(Boolean)
    .join("\n");
}

export function buildUserBase(level: LlmJudgeMetricLevel, payload: JudgePromptPayload): string {
  if (level === "span") return buildSpanUserBase(payload);
  if (level === "trace") return buildTraceUserBase(payload);
  return buildSessionUserBase(payload);
}

export function buildJudgePrompt(params: {
  level: LlmJudgeMetricLevel;
  payload: JudgePromptPayload;
  metricNames: readonly string[];
  criteriaByMetric?: Record<string, string>;
  systemPrompt?: string;
  fewShotExamples?: readonly AdaptiveMetricFewShotExample[];
}): { system: string; user: string } {
  const enrichedPayload = {
    ...params.payload,
    requested_metrics: params.metricNames.join(", "),
  };
  const userBase = buildUserBase(params.level, enrichedPayload);
  const criteria = criteriaForMetrics(params.metricNames, params.criteriaByMetric);
  const fewShots = formatFewShotExamples(params.fewShotExamples ?? []);

  return {
    system: params.systemPrompt ?? LLM_JUDGE_SYSTEM_PROMPT,
    user: `${userBase}${criteria}${fewShots}`,
  };
}
