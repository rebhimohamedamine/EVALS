import type { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

export type TraceConversation = {
  question: string;
  answer: string;
  userSpan: DashboardSpan | null;
  assistantSpan: DashboardSpan | null;
};

function safeParseJson(value: string) {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getSearchText(value: unknown): string | null {
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed.length > 0 ? trimmed : null;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  if (Array.isArray(value)) {
    const text = value
      .map((item) => getSearchText(item))
      .filter((item): item is string => typeof item === "string" && item.length > 0)
      .join("\n\n");

    return text.length > 0 ? text : null;
  }

  if (isRecord(value)) {
    if (typeof value.text === "string" && value.text.trim().length > 0) {
      return value.text.trim();
    }

    if (Array.isArray(value.parts)) {
      const parts = value.parts
        .map((part) => getSearchText(part))
        .filter((part): part is string => typeof part === "string" && part.length > 0);

      if (parts.length > 0) {
        return parts.join("\n\n");
      }
    }

    if (isRecord(value.content)) {
      return getSearchText(value.content);
    }

    if ("output" in value) {
      return getSearchText(value.output);
    }
  }

  return null;
}

function extractMessageText(rawValue: string | undefined, fallback: string) {
  if (!rawValue || rawValue.trim().length === 0) {
    return fallback;
  }

  const parsed = safeParseJson(rawValue);
  const extracted = getSearchText(parsed);
  if (extracted && extracted.length > 0) {
    return extracted;
  }

  return rawValue.trim().length > 0 ? rawValue : fallback;
}

export function getTraceConversation(
  trace: ObservabilityTrace,
  detail: DashboardTraceDetail | null,
): TraceConversation {
  if (!detail) {
    return {
      question: trace.input.prompt,
      answer: trace.output || "No assistant response captured.",
      userSpan: null,
      assistantSpan: null,
    };
  }

  const userSpan =
    detail.spans.find((span) => span.operationName === "messages" && span.attributes.direction === "in") ??
    null;
  const assistantSpan =
    [...detail.spans]
      .reverse()
      .find((span) => span.operationName === "messages" && span.attributes.direction === "out") ?? null;

  return {
    question: extractMessageText(userSpan?.attributes["input.value"], trace.input.prompt),
    answer: extractMessageText(
      assistantSpan?.attributes["output.value"],
      trace.output || "No assistant response captured.",
    ),
    userSpan,
    assistantSpan,
  };
}

export function getToolCallSpans(detail: DashboardTraceDetail | null): DashboardSpan[] {
  if (!detail) {
    return [];
  }

  return detail.spans.filter(
    (span) =>
      span.operationName.startsWith("tool.") ||
      span.operationName === "tools" ||
      span.attributes["openinference.span.kind"]?.toLowerCase() === "tool",
  );
}

export function formatDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "0 ms";
  }

  if (durationMs < 1000) {
    return `${Math.round(durationMs).toLocaleString()} ms`;
  }

  return `${(durationMs / 1000).toFixed(2)} s`;
}

export function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Date(parsed).toLocaleString();
}

export function getSpanLabel(span: DashboardSpan) {
  if (span.operationName.startsWith("tool.")) {
    return span.operationName.slice("tool.".length);
  }

  if (span.operationName === "messages") {
    if (span.attributes.direction === "in") return "User message";
    if (span.attributes.direction === "out") return "Assistant response";
  }

  return span.operationName;
}
