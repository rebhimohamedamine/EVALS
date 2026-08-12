import {
  addStepToTrace,
  completeTrace,
  createTrace,
  failTrace,
  type Trace,
  type TraceId,
} from "../../domain/trace";
import type { ParsedOtlpTrace } from "./otlp.types";

export function mapOtlpTraceToDomain(params: {
  parsed: ParsedOtlpTrace;
  apiKey: string;
}): Trace {
  let trace = createTrace({
    projectId: params.parsed.projectId,
    conversationId: params.parsed.conversationId,
    agentVersion: params.parsed.agentVersion,
    modelName: params.parsed.modelName,
    input: params.parsed.input,
    origin: params.parsed.origin,
    metadata: {
      ...params.parsed.metadata,
      otlpTraceId: params.parsed.traceId,
      origin: params.parsed.origin,
    },
    apiKey: params.apiKey,
  });

  trace = {
    ...trace,
    startedAt: params.parsed.startedAt,
  };

  const spanIdToStepId = new Map<string, string>();
  for (const span of params.parsed.spans) {
    spanIdToStepId.set(span.spanId, span.spanId);
  }

  for (const span of params.parsed.spans) {
    const parentId =
      span.parentSpanId && spanIdToStepId.has(span.parentSpanId)
        ? spanIdToStepId.get(span.parentSpanId) ?? null
        : null;

    trace = addStepToTrace(trace, {
      id: span.spanId,
      parentId,
      type: span.stepType,
      name: span.name,
      input: span.input,
      output: span.output,
      error: span.error,
      latencyMs: span.latencyMs,
      tokenUsage: span.tokenUsage,
      metadata: span.metadata,
      startedAt: span.startedAt,
      endedAt: span.endedAt,
    });
  }

  if (params.parsed.error) {
    return failTrace(trace, {
      error: params.parsed.error,
      metadata: { source: "otlp", origin: params.parsed.origin },
    });
  }

  return completeTrace(trace, {
    output: params.parsed.output,
    metadata: { source: "otlp", origin: params.parsed.origin },
  });
}

export function assignTraceId(trace: Trace, traceId: string): Trace {
  return {
    ...trace,
    id: traceId as TraceId,
  };
}
