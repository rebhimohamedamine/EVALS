"use client";

import type { ReactNode } from "react";
import { useEffect, useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronRight, Copy, Maximize2, Minimize2, Moon, Sparkles, Sun, TriangleAlert, X } from "lucide-react";

import {
  EvaluationHierarchyPanel,
  type HierarchyAccent,
  type HierarchyNode,
} from "@/components/observability/EvaluationHierarchyPanel";
import { AnnotationDrawer } from "@/components/annotations/AnnotationDrawer";
import { AnnotationPanel } from "@/components/annotations/AnnotationPanel";
import { MetricDrawer } from "@/components/observability/MetricDrawer";
import { EviContextBridge } from "@/components/evi/EviContextBridge";
import { useOptionalEvi } from "@/components/evi/EviProvider";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";
import type { EviCurrentUIContext } from "@/types/evi";
import type { MetricResultValue, MetricResultValues } from "./metric-results";
import { SpanTreePane, type TreeSelection } from "./trace-inspector/SpanTreePane";
import { DetailPane } from "./trace-inspector/DetailPane";
import { computeBarSegment } from "./trace-inspector/tree-model";
import { getDrawerCssVars } from "./trace-inspector/theme";

type InspectorFocus = "session" | "trace" | "span" | "event";
type InspectorView = "messages" | "timeline";
type InspectorTheme = "light" | "dark";
type InspectorPane = "navigation" | "details" | "annotations";
type InspectorDetailTab = "params" | "metrics" | "annotations";

type TraceSessionInspectorProps = {
  projectId: string;
  projectName: string;
  sessionId: string;
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  activeTraceId: string;
  activeSpanId?: string | null;
  activeEventKey?: string | null;
  focus: InspectorFocus;
  view: InspectorView;
  embedded?: boolean;
  theme?: InspectorTheme;
  metricValuesByView?: {
    sessions: MetricResultValues;
    traces: MetricResultValues;
    spans: MetricResultValues;
  };
  onSelectionChange?: (selection: {
    traceId: string;
    focus: InspectorFocus;
    spanId?: string | null;
    eventKey?: string | null;
    view?: InspectorView;
  }) => void;
  onClose?: () => void;
  onToggleTheme?: () => void;
};

type TraceConversation = {
  question: string;
  answer: string;
  userSpan: DashboardSpan | null;
  assistantSpan: DashboardSpan | null;
};

type ArtifactItem = {
  kind: "sql" | "table" | "chart" | "schema";
  name: string;
  role: "input" | "output";
  data: unknown;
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

function isPrimitive(value: unknown): value is string | number | boolean {
  return typeof value === "string" || typeof value === "number" || typeof value === "boolean";
}

function hasColumnsAndRows(value: unknown): value is { columns: unknown[]; rows: unknown[] } {
  return isRecord(value) && Array.isArray(value.columns) && Array.isArray(value.rows);
}

function formatLabel(value: string) {
  const withSpaces = value
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();

  if (withSpaces.length === 0) {
    return value;
  }

  return withSpaces.charAt(0).toUpperCase() + withSpaces.slice(1);
}

function truncateText(value: string, max = 100) {
  return value.length > max ? `${value.slice(0, max)}...` : value;
}

function formatDuration(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "0 ms";
  }

  if (durationMs < 1000) {
    return `${Math.round(durationMs).toLocaleString()} ms`;
  }

  return `${(durationMs / 1000).toFixed(2)} s`;
}


function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Date(parsed).toLocaleString();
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
        .map((part) => {
          if (!isRecord(part) || part.synthetic === true) {
            return null;
          }

          if (typeof part.text === "string" && part.text.trim().length > 0) {
            return part.text.trim();
          }

          return null;
        })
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

function getSpanKind(span: DashboardSpan) {
  const directKind = span.attributes["openinference.span.kind"]?.trim().toLowerCase();
  if (directKind) {
    return directKind;
  }

  if (span.operationName.startsWith("tool.")) {
    return "tool";
  }

  if (span.operationName.startsWith("retrieval.") || span.operationName === "datasources") {
    return "retriever";
  }

  if (span.operationName.startsWith("llm.")) {
    return "llm";
  }
  if (span.operationName === "messages") {
    return "message";
  }

  return "chain";
}

function getHierarchyAccent(span: DashboardSpan): HierarchyAccent {
  const kind = getSpanKind(span);

  if (kind === "tool") {
    return "tool";
  }
  if (kind === "retriever") {
    return "retriever";
  }
  if (kind === "llm") {
    return "llm";
  }
  if (kind === "agent") {
    return "agent";
  }
  if (kind === "message") {
    return "message";
  }

  return "default";
}

const SPAN_TYPE_STYLES: Record<string, { color: string; bg: string; border: string; label: string }> = {
  agent: { color: "#1F4B4A", bg: "rgba(31, 75, 74, 0.10)", border: "rgba(31, 75, 74, 0.28)", label: "Agent" },
  chain: { color: "#1F4B4A", bg: "rgba(31, 75, 74, 0.10)", border: "rgba(31, 75, 74, 0.28)", label: "Trace" },
  tool: { color: "#1D9E75", bg: "rgba(29, 158, 117, 0.10)", border: "rgba(29, 158, 117, 0.28)", label: "Tool" },
  llm: { color: "#BA7517", bg: "rgba(186, 117, 23, 0.12)", border: "rgba(186, 117, 23, 0.30)", label: "LLM" },
  retriever: { color: "#378ADD", bg: "rgba(55, 138, 221, 0.10)", border: "rgba(55, 138, 221, 0.28)", label: "Retriever" },
  message: { color: "#64748B", bg: "rgba(100, 116, 139, 0.10)", border: "rgba(100, 116, 139, 0.24)", label: "Message" },
  default: { color: "#64748B", bg: "rgba(100, 116, 139, 0.10)", border: "rgba(100, 116, 139, 0.24)", label: "Span" },
};

function getSpanTypeStyle(span: DashboardSpan) {
  return SPAN_TYPE_STYLES[getSpanKind(span)] ?? SPAN_TYPE_STYLES.default;
}

function getSpanLabel(span: DashboardSpan) {
  if (span.operationName === "messages") {
    if (span.attributes.direction === "in") {
      return "User message";
    }

    if (span.attributes.direction === "out") {
      return "Assistant response";
    }
  }

  if (span.operationName.startsWith("tool.")) {
    return span.operationName.slice("tool.".length);
  }

  if (span.operationName.startsWith("retrieval.")) {
    return span.operationName.slice("retrieval.".length);
  }

  if (span.operationName === "agent.run") {
    return span.attributes["agent.id"] ?? "Agent run";
  }

  if (span.operationName === "datasources") {
    return "Datasource retrieval";
  }

  if (span.operationName === "tools") {
    return "Tool registry";
  }

  return formatLabel(span.operationName);
}

function isCondensableSpan(span: DashboardSpan) {
  const kind = getSpanKind(span);
  const label = span.operationName;

  if (kind === "chain" || kind === "agent") {
    return !["messages", "agent.run"].includes(label);
  }

  return ["system_prompt", "message_prune_skipped", "usage", "query"].includes(label);
}

function getTraceConversation(trace: ObservabilityTrace, detail: DashboardTraceDetail | null): TraceConversation {
  if (!detail) {
    return {
      question: trace.input.prompt,
      answer: trace.output || "No assistant response captured.",
      userSpan: null,
      assistantSpan: null,
    };
  }

  const userSpan =
    detail.spans.find((span) => span.operationName === "messages" && span.attributes.direction === "in") ?? null;
  const assistantSpan =
    [...detail.spans]
      .reverse()
      .find((span) => span.operationName === "messages" && span.attributes.direction === "out") ?? null;

  return {
    question: extractMessageText(userSpan?.attributes["input.value"], trace.input.prompt),
    answer: extractMessageText(assistantSpan?.attributes["output.value"], trace.output || "No assistant response captured."),
    userSpan,
    assistantSpan,
  };
}

function getTimelineBounds(spans: DashboardSpan[]) {
  if (spans.length === 0) {
    return {
      startUs: 0,
      totalMs: 1,
    };
  }

  const startUs = Math.min(...spans.map((span) => span.startTimeUs));
  const endUs = Math.max(...spans.map((span) => span.startTimeUs + span.durationMs * 1000));

  return {
    startUs,
    totalMs: Math.max((endUs - startUs) / 1000, 1),
  };
}

function formatTimelineTimestamp(timestampUs: number) {
  const date = new Date(timestampUs / 1000);
  if (Number.isNaN(date.getTime())) {
    return "0 ms";
  }
  return date.toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    fractionalSecondDigits: 3,
  });
}

const ERROR_EVENT_PATTERN = /error|exception|fail/i;

function buildSpanHierarchy(detail: DashboardTraceDetail | null, traceId: string): HierarchyNode[] {
  if (!detail) {
    return [];
  }

  const sortedSpans = [...detail.spans].sort((left, right) => left.startTimeUs - right.startTimeUs);
  const childrenByParent = new Map<string | null, DashboardSpan[]>();

  for (const span of sortedSpans) {
    const existing = childrenByParent.get(span.parentSpanId) ?? [];
    existing.push(span);
    childrenByParent.set(span.parentSpanId, existing);
  }

  const rootSpan = sortedSpans.find((span) => span.parentSpanId === null) ?? null;
  const topLevelSpans = rootSpan
    ? (childrenByParent.get(rootSpan.spanId) ?? []).filter((span) => span.spanId !== rootSpan.spanId)
    : childrenByParent.get(null) ?? [];

  function buildNode(span: DashboardSpan): HierarchyNode {
    const childNodes = (childrenByParent.get(span.spanId) ?? []).map(buildNode);
    const eventNodes: HierarchyNode[] = span.events.map((event, index) => {
      const eventKey = `${event.name}:${event.timestamp}:${index}`;

      return {
        id: `event:${traceId}:${span.spanId}:${eventKey}`,
        type: "event",
        label: formatLabel(event.name),
        subtitle: formatTimestamp(event.timestamp),
        durationMs: null,
        status: null,
        metric: event.name,
        accent: ERROR_EVENT_PATTERN.test(event.name) ? "error" : "event",
        searchableText: `${event.name} ${event.timestamp}`,
        payload: {
          focus: "event",
          traceId,
          spanId: span.spanId,
          eventKey,
        },
        children: [],
      };
    });

    return {
      id: `span:${traceId}:${span.spanId}`,
      type: "span",
      label: getSpanLabel(span),
      subtitle: `${formatDuration(span.durationMs)} • ${span.status}`,
      durationMs: span.durationMs,
      status: span.status,
      tag: span.attributes["llm.model_name"] ?? span.attributes["model"] ?? null,
      metric: span.operationName,
      accent: getHierarchyAccent(span),
      condensable: isCondensableSpan(span),
      searchableText: `${getSpanLabel(span)} ${span.operationName} ${span.status} ${Object.keys(span.attributes).join(" ")}`,
      payload: {
        focus: "span",
        traceId,
        spanId: span.spanId,
      },
      children: [...childNodes, ...eventNodes],
    };
  }

  return topLevelSpans.map(buildNode);
}

function buildHierarchyTree(
  sessionId: string,
  traces: ObservabilityTrace[],
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>,
): HierarchyNode[] {
  const traceNodes = traces.map((trace, index) => ({
    id: `trace:${trace.traceId}`,
    type: "trace" as const,
    label: `Trace ${index + 1}`,
    subtitle: `${formatDuration(trace.durationMs)} • ${trace.status}`,
    durationMs: trace.durationMs,
    status: trace.status,
    tag: trace.model,
    metric: trace.model,
    accent: "trace" as const,
    searchableText: `${trace.input.prompt} ${trace.traceId} ${trace.model}`,
    payload: {
      focus: "trace" as const,
      traceId: trace.traceId,
    },
    children: buildSpanHierarchy(traceDetailsByTraceId[trace.traceId] ?? null, trace.traceId),
  }));

  return [
    {
      id: `session:${sessionId}`,
      type: "session" as const,
      label: sessionId,
      subtitle: `${traces.length} traces`,
      durationMs: traces.reduce((total, trace) => total + trace.durationMs, 0),
      status: traces.some((trace) => trace.status === "error") ? "error" : "ok",
      metric: "session",
      accent: "session" as const,
      searchableText: sessionId,
      payload: {
        focus: "session" as const,
      },
      children: traceNodes,
    },
  ];
}

function collectHierarchyMetrics(nodes: HierarchyNode[]): string[] {
  return nodes.flatMap((node) => [node.metric ?? "", ...collectHierarchyMetrics(node.children)]);
}

function getSelectedNodeId(
  focus: InspectorFocus,
  sessionId: string,
  activeTraceId: string,
  activeSpanId?: string | null,
  activeEventKey?: string | null,
) {
  if (focus === "session") {
    return `session:${sessionId}`;
  }

  if (focus === "event" && activeSpanId && activeEventKey) {
    return `event:${activeTraceId}:${activeSpanId}:${activeEventKey}`;
  }

  if (focus === "span" && activeSpanId) {
    return `span:${activeTraceId}:${activeSpanId}`;
  }

  return `trace:${activeTraceId}`;
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white/80 p-3">
      <p className="text-xs font-medium text-gray-500">{label}</p>
      <p className="mt-2 text-sm font-semibold text-gray-900">{value}</p>
    </div>
  );
}

function formatBoolean(value: boolean) {
  return value ? "true" : "false";
}

function getStatusCode(status: "ok" | "error") {
  return status === "ok" ? 0 : 1;
}

function getDateFromStartTimeUs(startTimeUs: number) {
  const ms = Math.floor(startTimeUs / 1000);
  return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : "";
}

function formatParamValue(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "—";
  }

  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

export type MetricDisplayItem = {
  label: string;
  value?: string | number | boolean | null;
  tone?: "default" | "good" | "bad" | "muted";
  detail?: string | null;
};

type MetricDisplaySection = {
  title: string;
  items: MetricDisplayItem[];
};

type ParamRow = {
  label: string;
  value: unknown;
};

function MetricPill({ item }: { item: MetricDisplayItem }) {
  if (item.value === undefined || item.value === null || item.value === "") {
    return null;
  }

  const value = typeof item.value === "boolean" ? formatBoolean(item.value) : String(item.value);
  const normalized = value.trim().toLowerCase();
  const tone =
    item.tone ??
    (normalized === "true" || normalized === "ok" || normalized === "passed"
      ? "good"
      : normalized === "false" || normalized === "error" || normalized === "failed"
        ? "bad"
        : "default");

  return (
    <span
      className={cn(
        "inline-flex max-w-full items-center rounded-md px-2 py-1 text-sm font-semibold tabular-nums",
        tone === "good" && "bg-emerald-50 text-emerald-700",
        tone === "bad" && "bg-red-50 text-red-700",
        tone === "muted" && "bg-gray-100 text-gray-500",
        tone === "default" && "bg-gray-100 text-gray-700",
      )}
      title={item.detail ?? value}
    >
      {value}
    </span>
  );
}

function MetricsCard({ section }: { section: MetricDisplaySection }) {
  const visibleItems = section.items.filter((item) => item.value !== undefined && item.value !== null && item.value !== "");

  if (visibleItems.length === 0) {
    return null;
  }

  return (
    <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <header className="border-b border-gray-200 px-4 py-3">
        <h3 className="text-base font-semibold text-gray-900">{section.title}</h3>
      </header>
      <div className="divide-y divide-gray-200">
        {visibleItems.map((item) => (
          <div key={item.label} className="flex min-h-12 items-center justify-between gap-3 px-4 py-2.5">
            <span className="min-w-0 text-sm font-medium text-gray-900">{item.label}</span>
            <MetricPill item={item} />
          </div>
        ))}
      </div>
    </section>
  );
}

function MetricsView({ sections }: { sections: MetricDisplaySection[] }) {
  const visibleSections = sections.filter((section) =>
    section.items.some((item) => item.value !== undefined && item.value !== null && item.value !== ""),
  );

  if (visibleSections.length === 0) {
    return (
      <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm leading-6 text-gray-500">
        No received metric scores for this selection.
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {visibleSections.map((section) => (
        <MetricsCard key={section.title} section={section} />
      ))}
    </div>
  );
}

function ParamsView({ rows }: { rows: ParamRow[] }) {
  const visibleRows = rows.filter((row) => row.value !== undefined && row.value !== null && row.value !== "");

  if (visibleRows.length === 0) {
    return <div className="rounded-lg border border-gray-200 bg-white p-4 text-sm text-gray-500">No parameters captured.</div>;
  }

  return (
    <section className="overflow-hidden rounded-lg border border-gray-200 bg-white">
      <header className="border-b border-gray-200 px-4 py-3">
        <h3 className="text-base font-semibold text-gray-900">Parameters</h3>
      </header>
      <div className="divide-y divide-gray-200">
        {visibleRows.map((row) => {
          const value = formatParamValue(row.value);
          const identifier = typeof row.value === "string" && looksLikeIdentifier(row.value);
          const longValue = value.length > 72 || value.includes("\n");

          return (
            <div
              key={row.label}
              className={cn(
                "grid min-h-12 gap-2 px-4 py-2.5",
                longValue ? "grid-cols-1" : "grid-cols-[112px_minmax(0,1fr)] items-center",
              )}
            >
              <span className="text-sm font-medium text-gray-900">{row.label}</span>
              <span
                className={cn(
                  "min-w-0 text-sm text-gray-900",
                  longValue ? "whitespace-pre-wrap break-words text-left leading-6" : "truncate text-right",
                  identifier && "break-all font-mono text-[12px]",
                )}
                title={value}
              >
                {value}
              </span>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function metricValueToDisplay(
  metric: { key: string; label: string },
  value?: MetricResultValue,
): MetricDisplayItem | null {
  if (!value) {
    return null;
  }

  const display =
    typeof value.score === "number" && Number.isFinite(value.score)
      ? `${Math.round(value.score * 100)}%`
      : value.display;

  return {
    label: value.metricLabel ?? metric.label,
    value: display,
    tone:
      value.passed === true
        ? "good"
        : value.passed === false
          ? "bad"
          : "default",
    detail: value.detail ?? null,
  };
}

function buildMetricSectionFromValues(
  title: string,
  values: Record<string, MetricResultValue> | undefined,
): MetricDisplaySection | null {
  if (!values || Object.keys(values).length === 0) {
    return null;
  }

  const items = Object.entries(values)
    .map(([key, value]) =>
      metricValueToDisplay(
        { key, label: value.metricLabel ?? formatLabel(key) },
        value,
      ),
    )
    .filter((item): item is MetricDisplayItem => item !== null);

  return items.length > 0 ? { title, items } : null;
}

function metricLabelsMatch(
  values: Record<string, MetricResultValue>,
  candidates: string[],
) {
  const normalized = candidates.filter(Boolean);
  if (normalized.length === 0) {
    return false;
  }

  return Object.values(values).some((metric) => {
    const labels = metric.labels ?? {};
    return Object.entries(labels).some(([key, value]) => {
      const normalizedKey = key.toLowerCase();
      return (
        ["entity_id", "trace_id", "span_id", "session_id", "id"].includes(normalizedKey) &&
        normalized.includes(value)
      );
    });
  });
}

export function resolveMetricValues(
  values: MetricResultValues,
  candidates: Array<string | null | undefined>,
) {
  const ids = candidates.filter((candidate): candidate is string => Boolean(candidate));
  for (const id of ids) {
    if (values[id]) {
      return values[id];
    }
  }

  for (const [entityId, metricValues] of Object.entries(values)) {
    if (
      ids.some(
        (id) =>
          entityId === id ||
          entityId.endsWith(`-${id}`) ||
          entityId.endsWith(`:${id}`) ||
          entityId.includes(id),
      ) ||
      metricLabelsMatch(metricValues, ids)
    ) {
      return metricValues;
    }
  }

  return undefined;
}

export function flattenMetricItems(values?: Record<string, MetricResultValue>) {
  if (!values) {
    return [];
  }

  return Object.entries(values)
    .map(([key, value]) =>
      metricValueToDisplay(
        { key, label: value.metricLabel ?? formatLabel(key) },
        value,
      ),
    )
    .filter((item): item is MetricDisplayItem => item !== null);
}

function selectInlineMetrics(values?: Record<string, MetricResultValue>) {
  const metrics = flattenMetricItems(values);
  const priority = ["faithfulness", "groundedness", "hallucination"];
  const prioritized = priority
    .map((keyword) => metrics.find((metric) => metric.label.toLowerCase().includes(keyword)))
    .filter((metric): metric is MetricDisplayItem => Boolean(metric));
  const rest = metrics.filter((metric) => !prioritized.includes(metric));
  return [...prioritized, ...rest].slice(0, 4);
}

function buildSelectedMetricSections({
  selectedFocus,
  sessionId,
  orderedTraces,
  activeTrace,
  activeDetail,
  activeSpan,
  metricValuesByView,
}: {
  selectedFocus: InspectorFocus;
  sessionId: string;
  orderedTraces: ObservabilityTrace[];
  activeTrace: ObservabilityTrace | null;
  activeDetail: DashboardTraceDetail | null;
  activeSpan: DashboardSpan | null;
  metricValuesByView: {
    sessions: MetricResultValues;
    traces: MetricResultValues;
    spans: MetricResultValues;
  };
}): MetricDisplaySection[] {
  const sections: MetricDisplaySection[] = [];

  if (selectedFocus === "session") {
    const sessionSection = buildMetricSectionFromValues(
      "Session Metrics",
      resolveMetricValues(metricValuesByView.sessions, [sessionId]),
    );
    if (sessionSection) sections.push(sessionSection);

    for (const trace of orderedTraces) {
      const traceSection = buildMetricSectionFromValues(
        `Trace ${orderedTraces.indexOf(trace) + 1} Metrics`,
        resolveMetricValues(metricValuesByView.traces, [trace.traceId, trace.sessionId]),
      );
      if (traceSection) sections.push(traceSection);
    }
  } else if (selectedFocus === "span" && activeSpan) {
    const spanMetricKey = activeTrace ? `${activeTrace.traceId}-${activeSpan.spanId}` : activeSpan.spanId;
    const spanSection = buildMetricSectionFromValues(
      "Span Metrics",
      resolveMetricValues(metricValuesByView.spans, [spanMetricKey, activeSpan.spanId, activeTrace?.traceId]),
    );
    if (spanSection) sections.push(spanSection);
  } else if (activeTrace) {
    const traceSection = buildMetricSectionFromValues(
      "Trace Metrics",
      resolveMetricValues(metricValuesByView.traces, [activeTrace.traceId, activeTrace.sessionId]),
    );
    if (traceSection) sections.push(traceSection);

    const sessionSection = buildMetricSectionFromValues(
      "Session Metrics",
      resolveMetricValues(metricValuesByView.sessions, [sessionId, activeTrace.sessionId]),
    );
    if (sessionSection) sections.push(sessionSection);
  }

  if (selectedFocus !== "span" && activeDetail) {
    for (const span of activeDetail.spans) {
      const spanMetricKey = activeTrace ? `${activeTrace.traceId}-${span.spanId}` : span.spanId;
      const spanSection = buildMetricSectionFromValues(
        `${getSpanLabel(span)} Metrics`,
        resolveMetricValues(metricValuesByView.spans, [spanMetricKey, span.spanId, activeTrace?.traceId]),
      );
      if (spanSection) sections.push(spanSection);
    }
  }

  return sections;
}

function SectionChevron({ open }: { open: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={cn("h-4 w-4 text-gray-400 transition-transform", open ? "rotate-90" : "")}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3.5L10.5 8 6 12.5" />
    </svg>
  );
}

function PaneShell({
  title,
  active,
  onToggle,
  children,
}: {
  title: string;
  active: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  return (
    <section className="relative flex h-full min-h-0 flex-col border-r border-gray-200/40 bg-transparent last:border-r-0">
      <div className="absolute right-2 top-2 z-10">
        <button
          type="button"
          onClick={onToggle}
          className="inline-flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 bg-white text-gray-500 transition hover:bg-gray-50 hover:text-gray-900"
          aria-label={active ? `Collapse ${title}` : `Expand ${title}`}
        >
          {active ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
        </button>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto [scrollbar-width:thin]">{children}</div>
    </section>
  );
}

function DetailSection({
  title,
  count,
  accentClass,
  children,
  defaultOpen = true,
}: {
  title: string;
  count?: number;
  accentClass?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);

  return (
    <section className="overflow-hidden border-b border-gray-200/60 bg-white last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex h-10 w-full items-center justify-between gap-3 bg-gray-50 px-4 text-left transition hover:bg-gray-100"
        aria-expanded={open}
      >
        <span className="flex items-center gap-2">
          <h3 className={cn("text-[13px] font-medium text-gray-500", accentClass)}>{title}</h3>
          {typeof count === "number" ? (
            <span className="rounded-md bg-gray-200/80 px-1.5 py-0.5 text-[11px] font-medium text-gray-500">
              {count}
            </span>
          ) : null}
        </span>
        <SectionChevron open={open} />
      </button>
      {open ? <div className="p-4 leading-[1.6]">{children}</div> : null}
    </section>
  );
}

function TableView({ columns, rows }: { columns: string[]; rows: Array<Record<string, unknown>> }) {
  return (
    <div>
      <span className="mb-2 inline-flex rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-600">
        table
      </span>
      <div className={cn("overflow-x-auto rounded-md border border-gray-200/70", rows.length > 6 && "max-h-[260px] overflow-y-auto")}>
      <table className="min-w-full text-sm">
        <thead className="sticky top-0 bg-gray-50 text-left text-xs font-normal text-gray-500">
          <tr>
            {columns.map((column) => (
              <th key={column} className="whitespace-nowrap px-3 py-2 font-normal">
                {formatLabel(column)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index} className={index % 2 === 0 ? "bg-white" : "bg-gray-50/70"}>
              {columns.map((column) => (
                <td key={column} className="max-w-[280px] px-3 py-2 text-[13px] text-gray-800">
                  {renderInlineValue(row[column])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </div>
  );
}

function renderInlineValue(value: unknown): string {
  if (value === null || value === undefined) {
    return "—";
  }

  if (typeof value === "string") {
    return value;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

function looksLikeIdentifier(value: string) {
  return (
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value) ||
    (/^[a-z0-9_-]{20,}$/i.test(value) && !value.includes(" "))
  );
}

function compactIdentifier(value: string) {
  return value.length > 13 ? `${value.slice(0, 8)}…${value.slice(-4)}` : value;
}

function detectCodeLanguage(label: string, value: string) {
  const normalizedLabel = label.toLowerCase();
  const trimmed = value.trim();
  if (normalizedLabel.includes("sql") || normalizedLabel.includes("query") || /^(select|insert|update|delete|with)\b/i.test(trimmed)) return "sql";
  if (normalizedLabel.includes("python") || /\b(def|import|from)\s+[\w.]+/.test(trimmed)) return "python";
  if (normalizedLabel.includes("json") || ((trimmed.startsWith("{") || trimmed.startsWith("[")) && safeParseJson(trimmed) !== null)) return "json";
  return null;
}

function CodeBlock({ value, language }: { value: string; language: string }) {
  const [copied, setCopied] = useState(false);
  const lineCount = value.split(/\r?\n/).length;

  async function copyValue() {
    await navigator.clipboard.writeText(value);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1200);
  }

  return (
    <div className={cn("relative overflow-hidden rounded-md border border-gray-200/70 bg-gray-50", lineCount > 20 && "max-h-[420px]")}>
      <div className="absolute right-2 top-2 z-10 flex items-center gap-1">
        <span className="rounded-md bg-gray-200/80 px-2 py-1 text-[11px] font-medium text-gray-600">
          {language}
        </span>
        <button
          type="button"
          onClick={() => void copyValue()}
          className="flex h-7 w-7 items-center justify-center rounded-md bg-white text-gray-500 ring-1 ring-gray-200 hover:text-gray-900"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
        </button>
      </div>
      <pre className={cn("overflow-x-auto p-3 pr-24 font-mono text-[13px] leading-[1.6] text-gray-800", lineCount > 20 && "overflow-y-auto")}>
        <code>{value}</code>
      </pre>
    </div>
  );
}

function ScalarValue({ value }: { value: string | number | boolean }) {
  if (typeof value === "boolean") {
    return (
      <span className={cn("rounded-md px-2 py-1 text-[11px] font-medium", value ? "bg-emerald-50 text-emerald-700" : "bg-red-50 text-red-700")}>
        {String(value)}
      </span>
    );
  }
  const text = String(value);
  if (looksLikeIdentifier(text)) {
    return (
      <span className="block truncate whitespace-nowrap font-mono text-[13px] text-gray-800" title={text}>
        {compactIdentifier(text)}
      </span>
    );
  }
  return <span className="text-[13px] text-gray-900">{text}</span>;
}

function ScalarList({ entries }: { entries: Array<[string, string | number | boolean]> }) {
  return (
    <div>
      {entries.map(([key, value]) => (
        <div key={key} className="flex min-h-9 items-center border-b border-gray-200/50 last:border-b-0">
          <span className="w-[120px] shrink-0 px-2 text-xs font-normal text-gray-500">{formatLabel(key)}</span>
          <span className="min-w-0 flex-1 px-2"><ScalarValue value={value} /></span>
        </div>
      ))}
    </div>
  );
}

function StructuredValue({ label = "value", value }: { label?: string; value: unknown }) {
  if (value === null || value === undefined || value === "") {
    return <div className="py-4 text-[13px] text-gray-500">No data recorded.</div>;
  }

  if (typeof value === "string") {
    const language = detectCodeLanguage(label, value);
    return language ? <CodeBlock value={value} language={language} /> : <ScalarList entries={[[label, value]]} />;
  }

  if (typeof value === "number" || typeof value === "boolean") {
    return <ScalarList entries={[[label, value]]} />;
  }

  if (Array.isArray(value)) {
    if (value.length === 0) {
      return <div className="py-4 text-[13px] text-gray-500">No items recorded.</div>;
    }

    if (value.every((entry) => isRecord(entry))) {
      const keys = [...new Set(value.flatMap((entry) => Object.keys(entry)))];
      if (keys.length > 0) {
        return <TableView columns={keys} rows={value as Array<Record<string, unknown>>} />;
      }
    }

    return <CodeBlock value={JSON.stringify(value, null, 2)} language="json" />;
  }

  if (hasColumnsAndRows(value)) {
    const columns = value.columns.map((column) => String(column));
    const rows = value.rows.map((row) => {
      if (isRecord(row)) return row;
      if (Array.isArray(row)) {
        return Object.fromEntries(columns.map((column, index) => [column, row[index]]));
      }
      return { value: row };
    });
    return <TableView columns={columns} rows={rows} />;
  }

  if (isRecord(value)) {
    const entries = Object.entries(value);
    const codeEntries = entries.filter(
      ([key, entryValue]) => typeof entryValue === "string" && detectCodeLanguage(key, entryValue) !== null,
    ) as Array<[string, string]>;
    const primitiveEntries = entries.filter(
      ([key, entryValue]) => isPrimitive(entryValue) && !codeEntries.some(([codeKey]) => codeKey === key),
    ) as Array<
      [string, string | number | boolean]
    >;
    const nestedEntries = entries.filter(([, entryValue]) => !isPrimitive(entryValue));

    return (
      <div className="space-y-3">
        {primitiveEntries.length > 0 ? <ScalarList entries={primitiveEntries} /> : null}
        {codeEntries.map(([key, entryValue]) => (
          <div key={key} className="border-t border-gray-200/60 pt-3 first:border-t-0 first:pt-0">
            <p className="mb-2 text-xs font-normal text-gray-500">{formatLabel(key)}</p>
            <CodeBlock value={entryValue} language={detectCodeLanguage(key, entryValue) ?? "text"} />
          </div>
        ))}
        {nestedEntries.map(([key, entryValue]) => (
          <div key={key} className="border-t border-gray-200/60 pt-3 first:border-t-0 first:pt-0">
            <p className="mb-2 text-xs font-normal text-gray-500">{formatLabel(key)}</p>
            <StructuredValue label={key} value={entryValue} />
          </div>
        ))}
      </div>
    );
  }

  return (
    <ScalarList entries={[[label, String(value)]]} />
  );
}

function PayloadSection({
  title,
  value,
}: {
  title: string;
  value: unknown;
}) {
  return (
    <DetailSection title={title}>
      <StructuredValue label={title.toLowerCase()} value={value} />
    </DetailSection>
  );
}

function MetadataSection({ entries }: { entries: Array<[string, string]> }) {
  if (entries.length === 0) {
    return null;
  }

  return (
    <DetailSection title="Metadata">
      <ScalarList entries={entries} />
    </DetailSection>
  );
}

function getSpanMetadataEntries(span: DashboardSpan) {
  return Object.entries(span.attributes)
    .filter(([key]) => key !== "input.value" && key !== "output.value")
    .map(([key, value]) => [formatLabel(key), value] as [string, string]);
}

function extractArtifacts(span: DashboardSpan): ArtifactItem[] {
  const artifacts: ArtifactItem[] = [];
  const rawInput = span.attributes["input.value"];
  const rawOutput = span.attributes["output.value"];
  const parsedInput = rawInput ? safeParseJson(rawInput) : null;
  const parsedOutput = rawOutput ? safeParseJson(rawOutput) : null;
  const inputRecord = isRecord(parsedInput) ? parsedInput : null;
  const outputRecord = isRecord(parsedOutput) ? parsedOutput : null;

  function pushArtifact(kind: ArtifactItem["kind"], name: string, role: ArtifactItem["role"], data: unknown) {
    if (data === null || data === undefined || data === "") {
      return;
    }
    const fingerprint = JSON.stringify(data);
    if (artifacts.some((artifact) => artifact.name === name && JSON.stringify(artifact.data) === fingerprint)) {
      return;
    }
    artifacts.push({ kind, name, role, data });
  }

  if (inputRecord && typeof inputRecord.query === "string" && inputRecord.query.trim().length > 0) {
    pushArtifact("sql", "query.sql", "input", inputRecord.query);
  }

  if (outputRecord && typeof outputRecord.sqlQuery === "string" && outputRecord.sqlQuery.trim().length > 0) {
    pushArtifact("sql", "query.sql", "output", outputRecord.sqlQuery);
  }

  if (outputRecord && isRecord(outputRecord.result) && hasColumnsAndRows(outputRecord.result)) {
    pushArtifact("table", "result table", "output", outputRecord.result);
  }

  if (
    outputRecord &&
    (typeof outputRecord.chartType === "string" || Array.isArray(outputRecord.data) || isRecord(outputRecord.config))
  ) {
    pushArtifact("chart", "chart output", "output", outputRecord);
  }

  if (
    outputRecord &&
    (Array.isArray(outputRecord.datasources) || Array.isArray(outputRecord.schema) || span.operationName === "tool.getSchema")
  ) {
    pushArtifact("schema", "schema output", "output", outputRecord);
  }

  return artifacts;
}

function ArtifactCard({ artifact }: { artifact: ArtifactItem }) {
  return (
    <DetailSection title={`${artifact.name} — ${artifact.role}`}>
      <div className="mb-2">
        <span className="rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-600">
          {artifact.kind}
        </span>
      </div>
      <StructuredValue label={artifact.name} value={artifact.data} />
    </DetailSection>
  );
}

function TimelineSection({
  detail,
  activeSpanId,
  onSelectSpan,
}: {
  detail: DashboardTraceDetail | null;
  activeSpanId?: string | null;
  onSelectSpan: (spanId: string) => void;
}) {
  const sortedSpans = useMemo(() => {
    return detail ? [...detail.spans].sort((left, right) => left.startTimeUs - right.startTimeUs) : [];
  }, [detail]);
  const bounds = useMemo(() => getTimelineBounds(sortedSpans), [sortedSpans]);
  const bottleneckSpanId = useMemo(() => {
    return sortedSpans.reduce<string | null>((currentId, span) => {
      const current = currentId ? sortedSpans.find((candidate) => candidate.spanId === currentId) : null;
      return !current || span.durationMs > current.durationMs ? span.spanId : currentId;
    }, null);
  }, [sortedSpans]);

  return (
    <section className="overflow-hidden border-b-[0.5px] border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b-[0.5px] border-gray-200 px-3 py-2">
        <span className="text-sm font-medium text-gray-600">Waterfall</span>
        <div className="flex flex-wrap gap-1">
          <Badge className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
            {detail ? `${detail.spans.length} spans` : "No spans"}
          </Badge>
          <Badge className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{formatDuration(bounds.totalMs)}</Badge>
        </div>
      </div>

      {sortedSpans.length > 0 ? (
        <div className="space-y-2 px-2 py-2">
          <div className="grid grid-cols-[minmax(104px,140px)_minmax(120px,1fr)_58px] gap-2 px-1 text-[11px] font-medium text-gray-500">
            <span>Step</span>
            <div className="flex min-w-0 items-center justify-between gap-2 overflow-hidden">
              <span className="truncate">{formatTimelineTimestamp(bounds.startUs)}</span>
              <span className="truncate text-right">{formatTimelineTimestamp(bounds.startUs + bounds.totalMs * 1000)}</span>
            </div>
            <span className="text-right">Duration</span>
          </div>

          {sortedSpans.map((span) => {
            const style = getSpanTypeStyle(span);
            const offset = ((span.startTimeUs - bounds.startUs) / 1000 / bounds.totalMs) * 100;
            const width = Math.max((span.durationMs / bounds.totalMs) * 100, 1.2);
            const isBottleneck = span.spanId === bottleneckSpanId;

            return (
              <button
                key={span.spanId}
                type="button"
                onClick={() => onSelectSpan(span.spanId)}
                className={cn(
                  "grid w-full grid-cols-[minmax(104px,140px)_minmax(120px,1fr)_58px] items-center gap-2 rounded-lg border-[0.5px] px-2 py-2.5 text-left transition",
                  activeSpanId === span.spanId
                    ? "bg-gray-50"
                    : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50",
                )}
                style={{ borderColor: activeSpanId === span.spanId ? style.border : undefined }}
                title={`${getSpanLabel(span)} · ${formatTimelineTimestamp(span.startTimeUs)} · ${formatDuration(span.durationMs)}`}
              >
                <div className="min-w-0">
                  <span className="block truncate text-xs font-medium text-gray-900">{getSpanLabel(span)}</span>
                  <span className="block truncate text-[11px] text-gray-500">{style.label} · {span.operationName}</span>
                </div>

                <div className="relative h-7 rounded-md bg-gray-100">
                  <div
                    className="absolute top-1/2 h-4 -translate-y-1/2 rounded-sm"
                    style={{
                      left: `${offset}%`,
                      width: `${width}%`,
                      backgroundColor: isBottleneck ? "#BA7517" : style.color,
                      opacity: isBottleneck ? 0.95 : 0.82,
                    }}
                  />
                </div>

                <span className="text-right text-[11px] font-semibold text-gray-700">{formatDuration(span.durationMs)}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="px-3 py-4 text-sm text-gray-500">No timeline data is available for this trace yet.</div>
      )}
    </section>
  );
}

function TraceStatusBar({
  trace,
}: {
  trace: ObservabilityTrace;
}) {
  return (
    <section className="rounded-xl border-[0.5px] border-gray-200 bg-white px-3 py-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="max-w-[320px] truncate rounded-md bg-gray-100 px-2 py-1 font-mono text-[11px] text-gray-700" title={trace.traceId}>
          {trace.traceId}
        </span>
        <Badge className={trace.status === "ok" ? "rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700" : "rounded-md bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"}>
          {trace.status}
        </Badge>
        <span className="rounded-md bg-gray-50 px-2 py-1 font-mono text-[11px] text-gray-600">
          {formatDuration(trace.durationMs)}
        </span>
        <span className="rounded-md bg-gray-50 px-2 py-1 font-mono text-[11px] text-gray-600">
          {trace.totalTokens.toLocaleString()} tokens
        </span>
      </div>
    </section>
  );
}

function InlineMetricStrip({ metrics }: { metrics: MetricDisplayItem[] }) {
  if (metrics.length === 0) {
    return null;
  }

  return (
    <section className="flex flex-wrap gap-2 rounded-xl border-[0.5px] border-gray-200 bg-white px-3 py-2">
      {metrics.map((metric) => (
        <div
          key={`${metric.label}-${String(metric.value)}`}
          className="inline-flex items-center gap-2 rounded-md border-[0.5px] border-gray-200 bg-gray-50 px-2 py-1"
          title={metric.detail ?? undefined}
        >
          <span className="text-xs font-medium text-gray-600">{metric.label}</span>
          <MetricPill item={metric} />
        </div>
      ))}
    </section>
  );
}

function MessageBubble({
  role,
  children,
}: {
  role: "user" | "assistant";
  children: ReactNode;
}) {
  const isAssistant = role === "assistant";

  return (
    <section
      className={cn(
        "rounded-xl border-[0.5px] px-4 py-3",
        isAssistant ? "border-gray-200 bg-white" : "border-gray-200 bg-gray-50",
      )}
    >
      <div className="mb-2 text-xs font-medium uppercase tracking-[0.08em] text-gray-500">
        {isAssistant ? "Assistant" : "User"}
      </div>
      <div className="whitespace-pre-wrap text-sm leading-6 text-gray-900">{children}</div>
    </section>
  );
}

function TraceThinkingBar({ detail }: { detail: DashboardTraceDetail | null }) {
  const [expanded, setExpanded] = useState(false);
  const intermediateSpans = useMemo(() => {
    if (!detail) {
      return [];
    }
    return detail.spans.filter((span) => {
      const kind = getSpanKind(span);
      return kind === "tool" || kind === "retriever" || kind === "llm";
    });
  }, [detail]);

  if (intermediateSpans.length === 0) {
    return null;
  }

  const visibleNames = intermediateSpans.slice(0, 4).map(getSpanLabel).join(" → ");
  const hiddenCount = Math.max(intermediateSpans.length - 4, 0);

  return (
    <section className="overflow-hidden rounded-xl border-[0.5px] border-gray-200 bg-white">
      <button
        type="button"
        onClick={() => setExpanded((current) => !current)}
        className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left hover:bg-gray-50"
      >
        <span className="min-w-0 truncate text-sm font-medium text-gray-700">
          {intermediateSpans.length} tool steps · {visibleNames}{hiddenCount > 0 ? ` +${hiddenCount}` : ""}
        </span>
        <ChevronRight className={cn("h-4 w-4 shrink-0 text-gray-400 transition-transform", expanded && "rotate-90")} />
      </button>
      {expanded ? (
        <div className="divide-y divide-gray-200 border-t-[0.5px] border-gray-200">
          {intermediateSpans.map((span) => {
            const style = getSpanTypeStyle(span);
            const input = span.attributes["input.value"] ? safeParseJson(span.attributes["input.value"]) ?? span.attributes["input.value"] : null;
            const output = span.attributes["output.value"] ? safeParseJson(span.attributes["output.value"]) ?? span.attributes["output.value"] : null;

            return (
              <div key={span.spanId} className="space-y-2 px-3 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span
                    className="rounded-md border-[0.5px] px-2 py-1 text-xs font-medium"
                    style={{ backgroundColor: style.bg, borderColor: style.border, color: style.color }}
                  >
                    {style.label}
                  </span>
                  <span className="text-sm font-medium text-gray-900">{getSpanLabel(span)}</span>
                  <span className="font-mono text-[11px] text-gray-500">{formatDuration(span.durationMs)}</span>
                </div>
                {input !== null ? <StructuredValue label="input" value={input} /> : null}
                {output !== null ? <StructuredValue label="output" value={output} /> : null}
              </div>
            );
          })}
        </div>
      ) : null}
    </section>
  );
}

function SessionConversationView({
  traces,
  traceDetailsByTraceId,
}: {
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
}) {
  return (
    <div className="space-y-3">
      {traces.map((trace, index) => {
        const conversation = getTraceConversation(trace, traceDetailsByTraceId[trace.traceId] ?? null);

        return (
          <DetailSection key={trace.traceId} title={`Trace ${index + 1}`}>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="mt-1 text-sm font-semibold text-gray-900">{trace.traceId}</h3>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge className={trace.status === "ok" ? "rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700" : "rounded-md bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"}>
                  {trace.status}
                </Badge>
                <Badge className="rounded-full bg-slate-100 text-slate-700">{formatDuration(trace.durationMs)}</Badge>
              </div>
            </div>

            <div className="space-y-3">
              <DetailSection title="Question">
                <p className="whitespace-pre-wrap text-sm leading-6 text-gray-900">{conversation.question}</p>
              </DetailSection>
              <DetailSection title="Response">
                <p className="whitespace-pre-wrap text-sm leading-[1.6] text-gray-900">{conversation.answer}</p>
              </DetailSection>
            </div>
          </DetailSection>
        );
      })}
    </div>
  );
}

function TraceView({
  trace,
  detail,
  metricValues,
}: {
  trace: ObservabilityTrace;
  detail: DashboardTraceDetail | null;
  metricValues?: Record<string, MetricResultValue>;
}) {
  const conversation = getTraceConversation(trace, detail);
  const inlineMetrics = selectInlineMetrics(metricValues);

  return (
    <div className="space-y-3">
      <TraceStatusBar trace={trace} />
      <InlineMetricStrip metrics={inlineMetrics} />
      <MessageBubble role="user">{conversation.question}</MessageBubble>
      <TraceThinkingBar detail={detail} />
      <MessageBubble role="assistant">{conversation.answer}</MessageBubble>
    </div>
  );
}

function SpanView({
  span,
}: {
  span: DashboardSpan;
}) {
  const kind = getSpanKind(span);
  const artifacts = useMemo(() => extractArtifacts(span), [span]);
  const rawInput = span.attributes["input.value"];
  const rawOutput = span.attributes["output.value"];
  const inputValue = rawInput ? safeParseJson(rawInput) ?? rawInput : null;
  const outputValue = rawOutput ? safeParseJson(rawOutput) ?? rawOutput : null;
  const inputMatchesOutput =
    inputValue !== null &&
    outputValue !== null &&
    JSON.stringify(inputValue) === JSON.stringify(outputValue);

  return (
    <div className="overflow-hidden bg-white">
      <header className="border-b border-gray-200/60 px-4 py-4">
        <h2 className="text-[15px] font-medium text-gray-900">{getSpanLabel(span)}</h2>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <Badge className="rounded-md bg-gray-100 px-2 py-1 text-[11px] font-medium text-gray-600">{kind}</Badge>
          <Badge className={span.status === "ok" ? "rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700" : "rounded-md bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"}>
            {span.status}
          </Badge>
          <span className="text-xs text-gray-500">{formatDuration(span.durationMs)}</span>
        </div>
        {span.status === "error" && span.attributes["error.message"] ? (
          <div
            data-test="span-error-message"
            className="mt-3 rounded-md border border-red-200 bg-red-50 p-3 text-red-800"
          >
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em]">
              <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Error message
            </p>
            <pre className="whitespace-pre-wrap break-words font-mono text-[12px]">
              {span.attributes["error.message"]}
            </pre>
          </div>
        ) : null}
      </header>

      {!inputMatchesOutput && inputValue !== null ? <PayloadSection title="Input" value={inputValue} /> : null}
      <PayloadSection title="Output" value={outputValue} />

      <DetailSection title="Artifacts" count={artifacts.length}>
        {artifacts.length > 0 ? (
          <div className="overflow-hidden rounded-md border border-gray-200/70">
            {artifacts.map((artifact, index) => (
              <ArtifactCard key={`${artifact.kind}-${index}`} artifact={artifact} />
            ))}
          </div>
        ) : (
          <div className="py-5 text-center text-[13px] text-gray-500">
            No artifacts were captured for this step.
          </div>
        )}
      </DetailSection>
    </div>
  );
}

function EventView({
  event,
  parentSpan,
}: {
  event: { name: string; timestamp: string; message?: string };
  parentSpan: DashboardSpan | null;
}) {
  const isError = ERROR_EVENT_PATTERN.test(event.name);
  const stacktrace = parentSpan?.attributes["exception.stacktrace"];

  return (
    <div className="space-y-5">
      <DetailSection title={formatLabel(event.name)}>
        <div className="flex flex-wrap items-center gap-3">
          {isError ? (
            <Badge className="gap-1 rounded-full bg-red-100 font-semibold text-red-700">
              <TriangleAlert className="h-3 w-3" aria-hidden="true" />
              error
            </Badge>
          ) : (
            <Badge className="rounded-full bg-cyan-100 text-cyan-700">event</Badge>
          )}
        </div>
        {event.message ? (
          <div
            data-test="event-error-message"
            className="mt-4 rounded-md border border-red-200 bg-red-50 p-3 text-red-800"
          >
            <p className="mb-1 flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-[0.08em]">
              <TriangleAlert className="h-3.5 w-3.5" aria-hidden="true" />
              Error message
            </p>
            <pre className="whitespace-pre-wrap break-words font-mono text-[12px]">{event.message}</pre>
            {stacktrace ? (
              <details className="mt-2">
                <summary className="cursor-pointer text-[11px] font-medium">Stack trace</summary>
                <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words font-mono text-[11px] text-red-700">
                  {stacktrace}
                </pre>
              </details>
            ) : null}
          </div>
        ) : null}
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard label="Timestamp" value={formatTimestamp(event.timestamp)} />
          <StatCard label="Parent step" value={parentSpan ? getSpanLabel(parentSpan) : "Unknown"} />
          <StatCard label="Operation" value={parentSpan?.operationName ?? "Unknown"} />
        </div>
      </DetailSection>
    </div>
  );
}

function getSessionParamRows(projectId: string, sessionId: string, traces: ObservabilityTrace[]): ParamRow[] {
  const ordered = [...traces].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  const firstTrace = ordered[0] ?? null;
  const lastTrace = ordered[ordered.length - 1] ?? null;
  const models = Array.from(new Set(ordered.map((trace) => trace.model).filter(Boolean)));
  const totalDurationMs = ordered.reduce((total, trace) => total + trace.durationMs, 0);
  const totalTokens = ordered.reduce((total, trace) => total + trace.totalTokens, 0);
  const totalToolCalls = ordered.reduce((total, trace) => total + trace.toolCalls.length, 0);
  const totalSpans = ordered.reduce((total, trace) => total + trace.spanCount, 0);

  return [
    { label: "ID", value: sessionId },
    { label: "Name", value: firstTrace?.input.prompt ? truncateText(firstTrace.input.prompt, 80) : "—" },
    { label: "Type", value: "session" },
    { label: "Created At", value: firstTrace ? formatTimestamp(firstTrace.createdAt) : "—" },
    { label: "Updated At", value: lastTrace ? formatTimestamp(lastTrace.createdAt) : "—" },
    { label: "Status Code", value: ordered.some((trace) => trace.status === "error") ? 1 : 0 },
    { label: "Project ID", value: projectId },
    { label: "Run ID", value: firstTrace?.traceId ?? "—" },
    { label: "Traces", value: ordered.length },
    { label: "Spans", value: totalSpans },
    { label: "Duration", value: formatDuration(totalDurationMs) },
    { label: "Tokens", value: totalTokens.toLocaleString() },
    { label: "Tool Calls", value: totalToolCalls },
    { label: "Models", value: models.length > 0 ? models.join(", ") : "—" },
    { label: "First Input", value: firstTrace?.input.prompt ?? "—" },
    { label: "Last Output", value: lastTrace?.output ?? "—" },
    { label: "Tags", value: "None" },
  ];
}

function getTraceParamRows(projectId: string, sessionId: string, trace: ObservabilityTrace): ParamRow[] {
  return [
    { label: "ID", value: trace.traceId },
    { label: "Name", value: trace.input.prompt ? truncateText(trace.input.prompt, 80) : "—" },
    { label: "Type", value: "trace" },
    { label: "Created At", value: formatTimestamp(trace.createdAt) },
    { label: "Updated At", value: formatTimestamp(trace.createdAt) },
    { label: "Status Code", value: getStatusCode(trace.status) },
    { label: "Project ID", value: projectId },
    { label: "Run ID", value: sessionId },
    { label: "Model", value: trace.model },
    { label: "Duration", value: formatDuration(trace.durationMs) },
    { label: "Tokens", value: trace.totalTokens.toLocaleString() },
    { label: "Spans", value: trace.spanCount },
    { label: "Tool Calls", value: trace.toolCalls.length },
    { label: "Tools", value: trace.toolCalls.length > 0 ? trace.toolCalls.join(", ") : "None" },
    { label: "Input", value: trace.input.prompt },
    { label: "Output", value: trace.output || "—" },
    { label: "Tags", value: "None" },
  ];
}

function getSpanParamRows(
  projectId: string,
  sessionId: string,
  trace: ObservabilityTrace,
  span: DashboardSpan,
): ParamRow[] {
  const rows: ParamRow[] = [
    { label: "ID", value: span.spanId },
    { label: "Name", value: getSpanLabel(span) },
    { label: "Type", value: getSpanKind(span) },
    { label: "Created At", value: formatTimestamp(getDateFromStartTimeUs(span.startTimeUs)) },
    { label: "Updated At", value: formatTimestamp(getDateFromStartTimeUs(span.startTimeUs + span.durationMs * 1000)) },
    { label: "Status Code", value: getStatusCode(span.status) },
    { label: "Project ID", value: projectId },
    { label: "Run ID", value: sessionId },
    { label: "Trace ID", value: trace.traceId },
    { label: "Parent Span", value: span.parentSpanId ?? "—" },
    { label: "Operation", value: span.operationName },
    { label: "Duration", value: formatDuration(span.durationMs) },
    { label: "Tags", value: "None" },
  ];

  for (const [key, value] of Object.entries(span.attributes)) {
    if (key === "input.value" || key === "output.value") {
      continue;
    }
    rows.push({ label: formatLabel(key), value });
  }

  return rows;
}

function DetailTabs({
  activeTab,
  onTabChange,
  tabs,
}: {
  activeTab: InspectorDetailTab;
  onTabChange: (tab: InspectorDetailTab) => void;
  tabs: Array<{ key: InspectorDetailTab; label: string }>;
}) {
  return (
    <div className="mb-3 grid grid-cols-3 rounded-lg bg-gray-100 p-1">
      {tabs.map((tab) => (
        <button
          key={tab.key}
          type="button"
          onClick={() => onTabChange(tab.key)}
          className={cn(
            "h-8 min-w-0 truncate rounded-md px-1.5 text-xs font-medium text-gray-600 transition",
            activeTab === tab.key && "bg-white text-gray-950",
          )}
        >
          {tab.label}
        </button>
      ))}
    </div>
  );
}

function InspectorDetailSurface({
  activeTab,
  onTabChange,
  metrics,
  params,
  children,
}: {
  activeTab: InspectorDetailTab;
  onTabChange: (tab: InspectorDetailTab) => void;
  metrics: MetricDisplaySection[];
  params: ParamRow[];
  children: ReactNode;
}) {
  return (
    <div className="flex min-h-0 flex-col gap-3">
      <DetailTabs
        activeTab={activeTab}
        onTabChange={onTabChange}
        tabs={[
          { key: "params", label: "Params" },
          { key: "metrics", label: "Metrics" },
          { key: "annotations", label: "Annotations" },
        ]}
      />
      {activeTab === "params" ? (
        <ParamsView rows={params} />
      ) : activeTab === "metrics" ? (
        <MetricsView sections={metrics} />
      ) : (
        children
      )}
    </div>
  );
}

export function TraceSessionInspector({
  projectId,
  projectName,
  sessionId,
  traces,
  traceDetailsByTraceId,
  activeTraceId,
  activeSpanId,
  activeEventKey,
  focus,
  view,
  embedded = false,
  theme = "light",
  metricValuesByView = { sessions: {}, traces: {}, spans: {} },
  onSelectionChange,
  onClose,
  onToggleTheme,
}: TraceSessionInspectorProps) {
  const router = useRouter();
  const pathname = usePathname();
  const evi = useOptionalEvi();
  const orderedTraces = useMemo(() => {
    return [...traces].sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  }, [traces]);
  const activeTrace = useMemo(() => {
    return orderedTraces.find((trace) => trace.traceId === activeTraceId) ?? orderedTraces[orderedTraces.length - 1] ?? null;
  }, [activeTraceId, orderedTraces]);
  const activeDetail = activeTrace ? traceDetailsByTraceId[activeTrace.traceId] ?? null : null;
  const activeSpan = useMemo(() => {
    if (!activeDetail || !activeSpanId) {
      return null;
    }

    return activeDetail.spans.find((span) => span.spanId === activeSpanId) ?? null;
  }, [activeDetail, activeSpanId]);
  const activeEvent = useMemo(() => {
    if (!activeSpan || !activeEventKey) {
      return null;
    }

    return (
      activeSpan.events.find((event, index) => `${event.name}:${event.timestamp}:${index}` === activeEventKey) ?? null
    );
  }, [activeEventKey, activeSpan]);
  const selectedFocus: InspectorFocus =
    focus === "session" ? "session" : activeEvent ? "event" : activeSpan ? "span" : "trace";
  const [localView, setLocalView] = useState<InspectorView>(view === "timeline" ? "timeline" : "messages");
  const selectedView = localView;
  const totalDuration = orderedTraces.reduce((total, trace) => total + trace.durationMs, 0);
  const totalTokens = orderedTraces.reduce((total, trace) => total + trace.totalTokens, 0);
  const [focusedPane, setFocusedPane] = useState<InspectorPane | null>(null);
  const [detailTab, setDetailTab] = useState<InspectorDetailTab>("params");
  const [annotationDrawerOpen, setAnnotationDrawerOpen] = useState(false);
  const [metricDrawerOpen, setMetricDrawerOpen] = useState(false);
  const [groupSelection, setGroupSelection] = useState<{ traceId: string; groupId: string; items: DashboardSpan[] } | null>(
    null,
  );

  const eviUiContext = useMemo<EviCurrentUIContext | null>(() => {
    if (!projectId) return null;
    const focusEntity =
      activeSpan && activeTrace
        ? ({
            type: "span" as const,
            id: activeSpan.spanId,
            trace_id: activeTrace.traceId,
          })
        : activeTrace
          ? ({ type: "trace" as const, id: activeTrace.traceId })
          : ({ type: "session" as const, id: sessionId });

    return {
      schema_version: "1.0",
      captured_at: new Date().toISOString(),
      route:
        selectedFocus === "span"
          ? "span.detail"
          : selectedFocus === "session"
            ? "session.detail"
            : "trace.detail",
      project_id: projectId,
      focus: focusEntity,
      conversation_id: sessionId,
      rendered_hints: {
        page_title: projectName,
        primary_label: activeTrace?.input.prompt?.slice(0, 200),
        error_preview:
          activeTrace?.status === "error"
            ? activeTrace.output.slice(0, 500)
            : undefined,
      },
    };
  }, [activeSpan, activeTrace, projectId, projectName, selectedFocus, sessionId]);

  useEffect(() => {
    setLocalView(view === "timeline" ? "timeline" : "messages");
    setGroupSelection(null);
  }, [activeTraceId, activeSpanId, view]);

  const hierarchyTree = useMemo(
    () => buildHierarchyTree(sessionId, orderedTraces, traceDetailsByTraceId),
    [orderedTraces, sessionId, traceDetailsByTraceId],
  );
  const metricOptions = useMemo(() => {
    return collectHierarchyMetrics(hierarchyTree);
  }, [hierarchyTree]);
  const selectedNodeId = getSelectedNodeId(selectedFocus, sessionId, activeTraceId, activeSpanId, activeEventKey);
  const selectedMetricSections = useMemo(() => {
    return buildSelectedMetricSections({
      selectedFocus,
      sessionId,
      orderedTraces,
      activeTrace,
      activeDetail,
      activeSpan,
      metricValuesByView,
    });
  }, [activeDetail, activeSpan, activeTrace, metricValuesByView, orderedTraces, selectedFocus, sessionId]);
  const selectedParamRows = useMemo(() => {
    if (selectedFocus === "session") {
      return getSessionParamRows(projectId, sessionId, orderedTraces);
    }

    if (selectedFocus === "span" && activeTrace && activeSpan) {
      return getSpanParamRows(projectId, sessionId, activeTrace, activeSpan);
    }

    if (activeTrace) {
      return getTraceParamRows(projectId, sessionId, activeTrace);
    }

    return [];
  }, [activeSpan, activeTrace, orderedTraces, projectId, selectedFocus, sessionId]);

  const currentInspectMetrics = useMemo(() => {
    if (activeSpan && activeTrace) {
      return (
        resolveMetricValues(metricValuesByView.spans, [
          `${activeTrace.traceId}-${activeSpan.spanId}`,
          activeSpan.spanId,
          activeTrace.traceId,
        ]) ?? {}
      );
    }

    if (activeTrace) {
      return resolveMetricValues(metricValuesByView.traces, [activeTrace.traceId, activeTrace.sessionId]) ?? {};
    }

    return {};
  }, [activeSpan, activeTrace, metricValuesByView]);

  const inspectLabel = activeSpan
    ? getSpanLabel(activeSpan)
    : activeTrace
      ? activeTrace.traceId
      : "Trace";

  function pushToSelection(
    nextTraceId: string,
    nextFocus: InspectorFocus,
    nextSpanId?: string | null,
    nextView: InspectorView = selectedView,
    nextEventKey?: string | null,
  ) {
    const params = new URLSearchParams();
    params.set("sessionId", sessionId);
    params.set("focus", nextFocus);
    params.set("view", nextView);

    if (nextSpanId) {
      params.set("spanId", nextSpanId);
    }

    if (nextEventKey) {
      params.set("eventKey", nextEventKey);
    }

    if (onSelectionChange) {
      onSelectionChange({
        traceId: nextTraceId,
        focus: nextFocus,
        spanId: nextSpanId,
        eventKey: nextEventKey,
        view: nextView,
      });
      return;
    }

    // Soft URL update — never show full-page navigation skeleton for step clicks.
    const href = `/dashboard/projects/${projectId}/traces/${nextTraceId}?${params.toString()}`;
    window.history.replaceState(window.history.state, "", href);
    router.replace(href);
  }

  function showSessionView() {
    if (onSelectionChange && activeTrace) {
      onSelectionChange({
        traceId: activeTrace.traceId,
        focus: "session",
        view: selectedView,
      });
      return;
    }

    const params = new URLSearchParams();
    params.set("sessionId", sessionId);
    params.set("focus", "session");
    params.set("view", selectedView);
    const href = `${pathname}?${params.toString()}`;
    window.history.replaceState(window.history.state, "", href);
    router.replace(href);
  }

  function handleNodeSelect(node: HierarchyNode) {
    if (node.payload.focus === "session") {
      showSessionView();
      return;
    }

    if (!node.payload.traceId) {
      return;
    }

    pushToSelection(
      node.payload.traceId,
      node.payload.focus,
      node.payload.spanId,
      selectedView,
      node.payload.eventKey,
    );
  }

  function toggleFocusedPane(pane: InspectorPane) {
    setFocusedPane((current) => (current === pane ? null : pane));
  }

  const treeSelection: TreeSelection = groupSelection
    ? { kind: "group", traceId: groupSelection.traceId, groupId: groupSelection.groupId, items: groupSelection.items }
    : selectedFocus === "session"
      ? { kind: "session" }
      : activeSpan && activeTrace
        ? { kind: "span", traceId: activeTrace.traceId, spanId: activeSpan.spanId }
        : activeTrace
          ? { kind: "trace", traceId: activeTrace.traceId }
          : { kind: "session" };

  function handleTreeSelect(selection: TreeSelection) {
    if (selection.kind === "session") {
      setGroupSelection(null);
      showSessionView();
    } else if (selection.kind === "trace") {
      setGroupSelection(null);
      pushToSelection(selection.traceId, "trace", null, selectedView);
    } else if (selection.kind === "span") {
      setGroupSelection(null);
      pushToSelection(selection.traceId, "span", selection.spanId, selectedView);
    } else {
      setGroupSelection({ traceId: selection.traceId, groupId: selection.groupId, items: selection.items });
    }
  }

  if (embedded) {
    const drawerTraceOriginMs =
      activeDetail && activeDetail.spans.length > 0
        ? Math.min(...activeDetail.spans.map((span) => span.startTimeUs / 1000))
        : 0;
    const drawerBarSegment =
      !groupSelection && activeTrace && activeSpan
        ? computeBarSegment(activeSpan.startTimeUs / 1000, activeSpan.durationMs, drawerTraceOriginMs, activeTrace.durationMs)
        : undefined;

    return (
      <>
        <div
          className="flex h-full max-h-screen min-h-0 flex-col overflow-hidden"
          style={{ ...getDrawerCssVars(theme), background: "var(--bg)", color: "var(--text)" }}
        >
          <header
            className="flex items-center justify-between gap-3 px-4 py-2.5"
            style={{ borderBottom: "1px solid var(--line)" }}
          >
            <h2 className="min-w-0 truncate text-[14px] font-semibold">Trace inspector</h2>
            <div className="flex shrink-0 items-center gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                data-test="ask-evi"
                onClick={() =>
                  evi?.openEvi({
                    seedMessage:
                      activeTrace?.status === "error" ? "Why did this fail?" : "Walk me through what happened.",
                  })
                }
                disabled={!evi}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Ask Evi
              </Button>
              <Button type="button" variant="outline" size="sm" className="h-8" onClick={() => setMetricDrawerOpen(true)}>
                Metrics
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8"
                onClick={() => setAnnotationDrawerOpen(true)}
                disabled={!activeTrace}
              >
                Annotate
              </Button>
              {onToggleTheme ? (
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onToggleTheme}>
                  {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
                </Button>
              ) : null}
              {onClose ? (
                <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={onClose}>
                  <X className="h-4 w-4" />
                </Button>
              ) : null}
            </div>
          </header>

          <div className="grid min-h-0 flex-1 grid-cols-[minmax(320px,46%)_minmax(0,1fr)]">
            <SpanTreePane
              sessionId={sessionId}
              traces={orderedTraces}
              traceDetailsByTraceId={traceDetailsByTraceId}
              activeTraceId={activeTrace?.traceId ?? orderedTraces[orderedTraces.length - 1]?.traceId ?? ""}
              selection={treeSelection}
              onSelect={handleTreeSelect}
            />

            {activeTrace ? (
              <DetailPane
                trace={activeTrace}
                span={groupSelection ? null : activeSpan}
                groupItems={groupSelection?.items ?? null}
                metricValues={currentInspectMetrics}
                barSegment={drawerBarSegment}
                onSelectSpanId={(spanId) => {
                  setGroupSelection(null);
                  pushToSelection(activeTrace.traceId, "span", spanId, selectedView);
                }}
                onAskEvi={(seedMessage) => evi?.openEvi({ seedMessage })}
              />
            ) : (
              <div className="flex min-h-0 flex-1 items-center justify-center p-6 text-[13px]" style={{ color: "var(--muted)" }}>
                Select a trace to inspect it.
              </div>
            )}
          </div>
        </div>

        {activeTrace ? (
          <>
            <AnnotationDrawer
              open={annotationDrawerOpen}
              traceId={activeTrace.traceId}
              spanId={activeSpan?.spanId}
              title="Annotate"
              theme={theme}
              onClose={() => setAnnotationDrawerOpen(false)}
            />
            <MetricDrawer
              open={metricDrawerOpen}
              title="Metrics"
              subtitle={inspectLabel}
              metrics={currentInspectMetrics}
              theme={theme}
              onClose={() => setMetricDrawerOpen(false)}
            />
          </>
        ) : null}
        <EviContextBridge context={eviUiContext} />
      </>
    );
  }

  return (
    <div
      className={cn(
        !embedded && "space-y-6",
        embedded &&
          "h-full min-h-0 space-y-2 [&_.gap-4]:gap-3 [&_.px-5]:px-4 [&_.rounded-2xl]:rounded-lg [&_.rounded-3xl]:rounded-xl [&_.shadow-sm]:shadow-none [&_pre]:text-xs",
        embedded && theme === "light" && "bg-gray-50 text-gray-900",
        embedded &&
          theme === "dark" &&
          "bg-[#0d0d0e] text-neutral-100 [&_.bg-white]:bg-[#111214] [&_.bg-gray-50]:bg-[#17181a] [&_.border-gray-200]:border-neutral-800 [&_.text-gray-900]:text-neutral-100 [&_.text-gray-800]:text-neutral-200 [&_.text-gray-700]:text-neutral-300 [&_.text-gray-600]:text-neutral-400 [&_.text-gray-500]:text-neutral-500",
      )}
    >
      {!embedded ? (
        <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-medium text-gray-500">Trace inspector</p>
              <h1 className="mt-2 text-2xl font-semibold text-gray-900">{projectName}</h1>
              <p className="mt-2 text-sm text-gray-600">
                Session {sessionId} with {orderedTraces.length} trace{orderedTraces.length === 1 ? "" : "s"}
              </p>
            </div>

            <div className="flex flex-wrap items-start gap-3">
              <Button
                type="button"
                variant="outline"
                size="sm"
                data-test="ask-evi"
                onClick={() =>
                  evi?.openEvi({
                    seedMessage:
                      activeTrace?.status === "error"
                        ? "Why did this fail?"
                        : "Walk me through what happened.",
                  })
                }
                disabled={!evi}
              >
                <Sparkles className="mr-1.5 h-3.5 w-3.5" />
                Ask Evi
              </Button>
              <div className="grid min-w-[300px] gap-3 sm:grid-cols-3">
                <StatCard label="Session traces" value={orderedTraces.length.toLocaleString()} />
                <StatCard label="Total duration" value={formatDuration(totalDuration)} />
                <StatCard label="Total tokens" value={totalTokens.toLocaleString()} />
              </div>
            </div>
          </div>
        </section>
      ) : null}

      <section
        className={cn(
          "grid min-h-0",
           embedded && focusedPane === null && "h-[calc(100vh-64px)] grid-cols-[32%_minmax(0,1fr)_22%] px-0",
           embedded && focusedPane !== null && "h-[calc(100vh-64px)] grid-cols-1 px-0",
          !embedded && focusedPane === null && "gap-4 xl:grid-cols-[360px_minmax(0,1fr)_360px]",
          !embedded && focusedPane !== null && "gap-4 grid-cols-1",
        )}
      >
        {(focusedPane === null || focusedPane === "navigation") && (
          <PaneShell
            title={selectedView === "timeline" ? "Timeline" : "Hierarchy"}
            active={focusedPane === "navigation"}
            onToggle={() => toggleFocusedPane("navigation")}
          >
            <div className="grid grid-cols-2 gap-1 border-b-[0.5px] border-gray-200 bg-white p-2">
              {(["messages", "timeline"] as const).map((nextView) => (
                <button
                  key={nextView}
                  type="button"
                  onClick={() => setLocalView(nextView)}
                  className={cn(
                    "h-8 rounded-md text-xs font-medium transition",
                    selectedView === nextView
                      ? "bg-gray-900 text-white"
                      : "bg-gray-100 text-gray-600 hover:bg-gray-200",
                  )}
                >
                  {nextView === "messages" ? "Hierarchy" : "Timeline"}
                </button>
              ))}
            </div>
            {selectedView === "timeline" ? (
              <TimelineSection
                detail={activeDetail}
                activeSpanId={activeSpanId}
                onSelectSpan={(spanId) => activeTrace && pushToSelection(activeTrace.traceId, "span", spanId, selectedView)}
              />
            ) : (
              <EvaluationHierarchyPanel
                tree={hierarchyTree}
                selectedNodeId={selectedNodeId}
                selectedTraceId={activeTraceId}
                selectedSpanId={activeSpanId}
                metricOptions={metricOptions}
                onSelectNode={handleNodeSelect}
              />
            )}
          </PaneShell>
        )}

        {(focusedPane === null || focusedPane === "details") && (
          <PaneShell title="Details" active={focusedPane === "details"} onToggle={() => toggleFocusedPane("details")}>
            <main className="min-h-0 min-w-0 p-2">
              {selectedFocus === "session" ? (
                <SessionConversationView traces={orderedTraces} traceDetailsByTraceId={traceDetailsByTraceId} />
              ) : selectedFocus === "event" && activeEvent ? (
                <EventView event={activeEvent} parentSpan={activeSpan} />
              ) : activeTrace && activeSpan ? (
                <SpanView span={activeSpan} />
              ) : activeTrace ? (
                <TraceView
                  trace={activeTrace}
                  detail={activeDetail}
                  metricValues={
                    resolveMetricValues(metricValuesByView.traces, [activeTrace.traceId, activeTrace.sessionId]) ??
                    resolveMetricValues(metricValuesByView.sessions, [sessionId, activeTrace.sessionId])
                  }
                />
              ) : (
                <section className="rounded-[28px] border border-gray-200 bg-white p-6 text-sm text-gray-500 shadow-sm">
                  No trace is currently selected.
                </section>
              )}
            </main>
          </PaneShell>
        )}

        {(focusedPane === null || focusedPane === "annotations") && (
          <PaneShell
            title="Inspector"
            active={focusedPane === "annotations"}
            onToggle={() => toggleFocusedPane("annotations")}
          >
            <div className="p-2">
              <InspectorDetailSurface
                activeTab={detailTab}
                onTabChange={setDetailTab}
                metrics={selectedMetricSections}
                params={selectedParamRows}
              >
                {activeTrace ? (
                  <AnnotationPanel
                    traceId={activeTrace.traceId}
                    spanId={activeSpan?.spanId ?? undefined}
                    title={activeSpan ? "Span annotations" : "Trace annotations"}
                  />
                ) : (
                  <section className="rounded-[28px] border border-gray-200 bg-white p-5 text-sm text-gray-500 shadow-sm">
                    Select a trace or span to annotate it.
                  </section>
                )}
              </InspectorDetailSurface>
            </div>
          </PaneShell>
        )}
      </section>
      <EviContextBridge context={eviUiContext} />
    </div>
  );
}
