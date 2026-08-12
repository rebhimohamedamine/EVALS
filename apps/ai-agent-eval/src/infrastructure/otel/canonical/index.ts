import type { StepType, TokenUsage, TraceOrigin } from "../../../domain/trace";
import { isTraceOrigin } from "../../../domain/trace";

export type CanonicalSpan = {
  stepType: StepType;
  input: unknown;
  output: unknown;
  tokenUsage: TokenUsage | null;
  modelName: string | null;
};

function asString(value: unknown): string | null {
  if (typeof value === "string" && value.trim().length > 0) return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return null;
}

function readTokenUsage(attributes: Record<string, unknown>): TokenUsage | null {
  const promptTokens = Number(
    attributes["gen_ai.usage.prompt_tokens"] ??
      attributes["llm.token_count.prompt"] ??
      attributes["gen_ai.usage.input_tokens"] ??
      0,
  );
  const completionTokens = Number(
    attributes["gen_ai.usage.completion_tokens"] ??
      attributes["llm.token_count.completion"] ??
      attributes["gen_ai.usage.output_tokens"] ??
      0,
  );
  const totalTokens = Number(
    attributes["gen_ai.usage.total_tokens"] ??
      attributes["llm.token_count.total"] ??
      promptTokens + completionTokens,
  );
  if (!Number.isFinite(totalTokens) || totalTokens <= 0) return null;
  return {
    promptTokens: Number.isFinite(promptTokens) ? promptTokens : 0,
    completionTokens: Number.isFinite(completionTokens) ? completionTokens : 0,
    totalTokens,
  };
}

function inferFromOpenInference(kind: string): StepType | null {
  const normalized = kind.toLowerCase();
  if (normalized === "llm" || normalized.includes("llm")) return "llm_call";
  if (normalized === "tool" || normalized.includes("tool")) return "tool_call";
  if (normalized.includes("retriev")) return "retrieval";
  if (
    normalized.includes("agent") ||
    normalized.includes("chain") ||
    normalized.includes("workflow")
  ) {
    return "reasoning";
  }
  return null;
}

function inferFromGenAi(attributes: Record<string, unknown>): StepType | null {
  const operation = asString(attributes["gen_ai.operation.name"])?.toLowerCase();
  if (!operation) return null;
  if (
    operation.includes("chat") ||
    operation.includes("completion") ||
    operation.includes("generate") ||
    operation === "llm"
  ) {
    return "llm_call";
  }
  if (operation.includes("embed") || operation.includes("retriev")) {
    return "retrieval";
  }
  if (operation.includes("tool") || operation.includes("execute_tool")) {
    return "tool_call";
  }
  return null;
}

function inferFromTraceloop(attributes: Record<string, unknown>): StepType | null {
  const entity =
    asString(attributes["traceloop.span.kind"])?.toLowerCase() ??
    asString(attributes["llm.request.type"])?.toLowerCase();
  if (!entity) return null;
  if (entity.includes("llm") || entity === "completion" || entity === "chat") {
    return "llm_call";
  }
  if (entity.includes("tool")) return "tool_call";
  if (entity.includes("retriev") || entity.includes("vector")) return "retrieval";
  if (entity.includes("workflow") || entity.includes("task")) return "reasoning";
  return null;
}

function inferFromName(name: string): StepType | null {
  if (name.startsWith("tool.")) return "tool_call";
  if (name.startsWith("llm.")) return "llm_call";
  if (name.startsWith("retrieval.")) return "retrieval";
  if (name.startsWith("ai.")) return "llm_call";
  return null;
}

function readInput(attributes: Record<string, unknown>): unknown {
  return (
    attributes["input.value"] ??
    attributes["gen_ai.prompt"] ??
    attributes["gen_ai.input.messages"] ??
    attributes["llm.input_messages"] ??
    attributes["llm.prompts"] ??
    null
  );
}

function readOutput(attributes: Record<string, unknown>): unknown {
  return (
    attributes["output.value"] ??
    attributes["gen_ai.completion"] ??
    attributes["gen_ai.output.messages"] ??
    attributes["llm.output_messages"] ??
    attributes["llm.completions"] ??
    null
  );
}

function readModelName(attributes: Record<string, unknown>): string | null {
  return (
    asString(attributes["gen_ai.request.model"]) ??
    asString(attributes["gen_ai.response.model"]) ??
    asString(attributes["llm.model_name"]) ??
    asString(attributes["llm.model"]) ??
    null
  );
}

/**
 * Map OTEL / OpenInference / OpenLLMetry / gen_ai attributes onto qwery step types.
 */
export function canonicalizeSpan(params: {
  name: string;
  attributes: Record<string, unknown>;
  scopeName?: string | null;
}): CanonicalSpan {
  const { name, attributes } = params;
  const openInferenceKind = asString(attributes["openinference.span.kind"]) ?? "";
  const stepType =
    inferFromOpenInference(openInferenceKind) ??
    inferFromGenAi(attributes) ??
    inferFromTraceloop(attributes) ??
    inferFromName(name) ??
    (asString(attributes["span.kind"])
      ? inferFromOpenInference(String(attributes["span.kind"]))
      : null) ??
    "custom";

  return {
    stepType,
    input: readInput(attributes),
    output: readOutput(attributes),
    tokenUsage: readTokenUsage(attributes),
    modelName: readModelName(attributes),
  };
}

export function resolveOriginFromAttributes(params: {
  resourceAttributes: Record<string, unknown>;
  rootAttributes: Record<string, unknown>;
}): TraceOrigin {
  const candidates = [
    params.rootAttributes["evals.origin"],
    params.rootAttributes["qwery.origin"],
    params.rootAttributes["langwatch.origin"],
    params.resourceAttributes["evals.origin"],
    params.resourceAttributes["qwery.origin"],
    params.resourceAttributes["langwatch.origin"],
    params.rootAttributes["origin"],
  ];
  for (const candidate of candidates) {
    if (isTraceOrigin(candidate)) return candidate;
  }

  const scopeHints = [
    asString(params.rootAttributes["evaluation.run_id"]),
    asString(params.resourceAttributes["evaluation.run_id"]),
    asString(params.rootAttributes["langwatch.evaluation"]),
  ];
  if (scopeHints.some((value) => value != null)) return "evaluation";

  const sdkName = asString(params.resourceAttributes["telemetry.sdk.name"]) ?? "";
  if (sdkName.toLowerCase().includes("scenario")) return "simulation";

  return "application";
}
