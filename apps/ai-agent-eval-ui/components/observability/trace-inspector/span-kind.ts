import type { DashboardSpan } from "@/types/observability";

export type SpanKind = "llm" | "tool" | "group" | "message" | "usage" | "retriever" | "default";

export type SpanKindStyle = {
  label: string;
  color: string;
  glyph: string;
};

/**
 * One place for the kind-to-style map. Glyph paths are 24x24 viewBox SVG
 * path data, filled solid (not outline), matching the reference mockup
 * exactly rather than approximating with a generic icon set.
 */
export const SPAN_KIND_STYLES: Record<SpanKind, SpanKindStyle> = {
  llm: {
    label: "LLM",
    color: "#c2570c",
    glyph: "M12 2l2.4 7.6L22 12l-7.6 2.4L12 22l-2.4-7.6L2 12l7.6-2.4z",
  },
  tool: {
    label: "Tool",
    color: "#15803d",
    glyph: "M13 2L4 14h6l-1 8 9-12h-6z",
  },
  group: {
    label: "Context",
    color: "#475467",
    glyph: "M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5v2.5l-9 5-9-5z",
  },
  message: {
    label: "Message",
    color: "#475467",
    glyph: "M4 4h16a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1H9l-5 4V5a1 1 0 0 1 1-1z",
  },
  usage: {
    label: "Usage",
    color: "#7c4dbd",
    glyph: "M4 13h4v8H4zM10 3h4v18h-4zM16 9h4v12h-4z",
  },
  retriever: {
    label: "Datasource",
    color: "#1d6fb8",
    glyph: "M12 3c4.4 0 8 1.1 8 2.5S16.4 8 12 8 4 6.9 4 5.5 7.6 3 12 3zM4 8.3c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v3.2c0 1.4-3.6 2.5-8 2.5s-8-1.1-8-2.5zM4 14.5c0 1.4 3.6 2.5 8 2.5s8-1.1 8-2.5v3.2C20 19.1 16.4 20.2 12 20.2s-8-1.1-8-2.5z",
  },
  default: {
    label: "Span",
    color: "#475467",
    glyph: "M12 3l9 5-9 5-9-5zM3 12.5l9 5 9-5v2.5l-9 5-9-5z",
  },
};

export const ERROR_TILE_COLOR = "#c62828";

/**
 * Maps a span's raw operationName/attributes to one of the fixed kind
 * buckets the icon map understands. Mirrors the existing getSpanKind
 * heuristic in TraceSessionInspector, extended with "usage" and
 * "retriever" (renamed "Datasource" in this design) as first-class kinds.
 */
export function getDisplaySpanKind(span: DashboardSpan): SpanKind {
  const direct = span.attributes["openinference.span.kind"]?.trim().toLowerCase();

  if (span.operationName === "usage") return "usage";
  if (span.operationName === "messages") return "message";
  if (span.operationName.startsWith("tool.")) return "tool";
  if (span.operationName.startsWith("retrieval.") || span.operationName === "datasources") return "retriever";
  if (span.operationName.startsWith("llm.") || direct === "llm") return "llm";
  if (direct === "tool") return "tool";
  if (direct === "retriever") return "retriever";

  return "default";
}

export function getSpanKindStyle(kind: SpanKind): SpanKindStyle {
  return SPAN_KIND_STYLES[kind] ?? SPAN_KIND_STYLES.default;
}

function formatOperationLabel(value: string): string {
  const withSpaces = value.replace(/([a-z0-9])([A-Z])/g, "$1 $2").replace(/[_-]+/g, " ").trim();
  if (withSpaces.length === 0) return value;
  return withSpaces.charAt(0).toUpperCase() + withSpaces.slice(1);
}

/** Human label for a span row, matching the existing getSpanLabel naming rules. */
export function getDisplaySpanLabel(span: DashboardSpan): string {
  if (span.operationName === "messages") {
    if (span.attributes.direction === "in") return "User message";
    if (span.attributes.direction === "out") return "Assistant response";
  }
  if (span.operationName.startsWith("tool.")) return span.operationName.slice("tool.".length);
  if (span.operationName.startsWith("retrieval.")) return span.operationName.slice("retrieval.".length);
  if (span.operationName === "datasources") return "Datasource retrieval";
  if (span.operationName === "tools") return "Tool registry";
  if (span.operationName === "query") return "Query";
  if (span.operationName === "system_prompt") return "System prompt";
  if (span.operationName === "usage") return "Usage";

  return formatOperationLabel(span.operationName);
}
