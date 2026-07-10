import type {
  EvalSpanEvidence,
  EvalTraceEvidence,
} from "../domain/evaluation";
import type { Trace, TraceStep } from "../domain/trace";

function stringify(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === undefined || value === null) return "";
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function stepToSpanEvidence(step: TraceStep): EvalSpanEvidence {
  const component =
    step.type === "llm_call" || step.type === "retrieval" ? "llm" : "code";
  const metadata = step.metadata ?? {};
  return {
    spanId: step.id,
    name: step.name,
    component,
    input: stringify(step.input),
    output: stringify(step.output),
    toolName:
      typeof metadata["tool.name"] === "string"
        ? metadata["tool.name"]
        : step.type === "tool_call"
          ? step.name
          : undefined,
    toolArguments: metadata["tool.arguments"],
    startedAt: step.startedAt.toISOString(),
    endedAt: step.endedAt.toISOString(),
    latencyMs: step.latencyMs,
    runtimeMs: step.latencyMs,
    error: step.error ?? undefined,
    metadata,
  };
}

export function traceToEvalEvidence(trace: Trace): EvalTraceEvidence {
  const inputRecord =
    typeof trace.input === "object" && trace.input !== null
      ? (trace.input as Record<string, unknown>)
      : {};
  const userMessage =
    typeof trace.input === "string"
      ? trace.input
      : stringify(inputRecord["prompt"] ?? inputRecord["user_message"] ?? trace.input);

  return {
    traceId: trace.id,
    spans: trace.steps.map(stepToSpanEvidence),
    totalLatencyMs: trace.totalLatencyMs,
    finalOutput: stringify(trace.output),
    failureMode: trace.status === "failed" ? "error" : "none",
    metadata: {
      ...trace.metadata,
      user_message: userMessage,
      model: trace.modelName,
    },
  };
}

export function filterTraceEvidenceForSpan(
  trace: EvalTraceEvidence,
  spanId: string,
): EvalTraceEvidence {
  const spans = (trace.spans ?? []).filter((span) => span.spanId === spanId);
  const targetSpan = spans[0];
  return {
    ...trace,
    spans,
    metadata: {
      ...(trace.metadata ?? {}),
      span_id: spanId,
      span_name: targetSpan?.name,
    },
  };
}
