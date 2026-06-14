"use client";

import type { ReactNode } from "react";
import { useMemo, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import { Check, Copy, Maximize2, Minimize2 } from "lucide-react";

import {
  EvaluationHierarchyPanel,
  type HierarchyAccent,
  type HierarchyNode,
} from "@/components/observability/EvaluationHierarchyPanel";
import { AnnotationPanel } from "@/components/annotations/AnnotationPanel";
import { useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { DashboardSpan, DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type InspectorFocus = "session" | "trace" | "span" | "event";
type InspectorView = "messages" | "timeline";
type InspectorTheme = "light" | "dark";
type InspectorPane = "navigation" | "details" | "annotations";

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
  onSelectionChange?: (selection: {
    traceId: string;
    focus: InspectorFocus;
    spanId?: string | null;
    eventKey?: string | null;
    view?: InspectorView;
  }) => void;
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
        accent: "event",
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

  return (
    <section className="overflow-hidden border-b border-gray-200 bg-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-3 py-2">
        <div>
          <h2 className="text-sm font-medium text-gray-600">Timeline</h2>
        </div>
        <div className="flex flex-wrap gap-1">
          <Badge className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">
            {detail ? `${detail.spans.length} spans` : "No spans"}
          </Badge>
          <Badge className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] text-slate-700">{formatDuration(bounds.totalMs)}</Badge>
        </div>
      </div>

      {sortedSpans.length > 0 ? (
        <div className="space-y-1 px-2 py-2">
          <div className="grid grid-cols-[minmax(130px,210px)_1fr_64px] gap-2 px-1 text-[11px] font-medium text-gray-500">
            <span>Step</span>
            <div className="grid grid-cols-5 gap-2">
              {Array.from({ length: 5 }, (_, index) => (
                <span key={index}>{formatDuration((bounds.totalMs * index) / 4)}</span>
              ))}
            </div>
            <span className="text-right">Duration</span>
          </div>

          {sortedSpans.map((span) => {
            const kind = getSpanKind(span);
            const offset = ((span.startTimeUs - bounds.startUs) / 1000 / bounds.totalMs) * 100;
            const width = Math.max((span.durationMs / bounds.totalMs) * 100, 1.2);

            return (
              <button
                key={span.spanId}
                type="button"
                onClick={() => onSelectSpan(span.spanId)}
                className={cn(
                  "grid w-full grid-cols-[minmax(130px,210px)_1fr_64px] items-center gap-2 rounded-md border px-2 py-1.5 text-left transition",
                  activeSpanId === span.spanId
                    ? "border-violet-200 bg-violet-50"
                    : "border-gray-200 bg-white hover:border-gray-300 hover:bg-gray-50",
                )}
              >
                <div className="min-w-0">
                  <span className="block truncate text-xs font-medium text-gray-900">{getSpanLabel(span)}</span>
                  <span className="block truncate text-[11px] text-gray-500">{span.operationName}</span>
                </div>

                <div className="relative h-4 rounded-sm bg-gray-100">
                  <div
                    className={cn(
                      "absolute top-1/2 h-2.5 -translate-y-1/2 rounded-sm",
                      kind === "tool"
                        ? "bg-pink-500"
                        : kind === "retriever"
                          ? "bg-emerald-500"
                          : kind === "llm"
                            ? "bg-amber-500"
                            : "bg-violet-500",
                    )}
                    style={{
                      left: `${offset}%`,
                      width: `${width}%`,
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
}: {
  trace: ObservabilityTrace;
  detail: DashboardTraceDetail | null;
}) {
  const conversation = getTraceConversation(trace, detail);

  return (
    <div className="space-y-4">
      <section className="flex items-center justify-between gap-4 rounded-lg border border-gray-200/70 bg-white px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-sm font-medium text-gray-900">{trace.input.prompt || "Trace"}</p>
          <span className="mt-1 inline-flex rounded-md bg-gray-100 px-2 py-1 font-mono text-[11px] text-gray-600" title={trace.traceId}>
            {trace.traceId.length > 13 ? `${trace.traceId.slice(0, 8)}…${trace.traceId.slice(-4)}` : trace.traceId}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <Badge className={trace.status === "ok" ? "rounded-md bg-emerald-50 px-2 py-1 text-[11px] font-medium text-emerald-700" : "rounded-md bg-red-50 px-2 py-1 text-[11px] font-medium text-red-700"}>
            {trace.status}
          </Badge>
          <span className="text-xs text-gray-500">{formatDuration(trace.durationMs)}</span>
        </div>
      </section>

      <DetailSection title="Question">
        <p className="whitespace-pre-wrap text-sm leading-6 text-gray-900">{conversation.question}</p>
      </DetailSection>

      <DetailSection title="Response">
        <p className="whitespace-pre-wrap text-sm leading-[1.6] text-gray-900">{conversation.answer}</p>
      </DetailSection>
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
  event: { name: string; timestamp: string };
  parentSpan: DashboardSpan | null;
}) {
  return (
    <div className="space-y-5">
      <DetailSection title={formatLabel(event.name)}>
        <div className="flex flex-wrap items-center gap-3">
          <Badge className="rounded-full bg-cyan-100 text-cyan-700">event</Badge>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          <StatCard label="Timestamp" value={formatTimestamp(event.timestamp)} />
          <StatCard label="Parent step" value={parentSpan ? getSpanLabel(parentSpan) : "Unknown"} />
          <StatCard label="Operation" value={parentSpan?.operationName ?? "Unknown"} />
        </div>
      </DetailSection>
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
  onSelectionChange,
}: TraceSessionInspectorProps) {
  const router = useRouter();
  const pathname = usePathname();
  const { beginNavigation } = useDashboardNavigationFeedback();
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
  const selectedView: InspectorView = view === "timeline" ? "timeline" : "messages";
  const totalDuration = orderedTraces.reduce((total, trace) => total + trace.durationMs, 0);
  const totalTokens = orderedTraces.reduce((total, trace) => total + trace.totalTokens, 0);
  const [focusedPane, setFocusedPane] = useState<InspectorPane | null>(null);

  const hierarchyTree = useMemo(
    () => buildHierarchyTree(sessionId, orderedTraces, traceDetailsByTraceId),
    [orderedTraces, sessionId, traceDetailsByTraceId],
  );
  const metricOptions = useMemo(() => {
    return collectHierarchyMetrics(hierarchyTree);
  }, [hierarchyTree]);
  const selectedNodeId = getSelectedNodeId(selectedFocus, sessionId, activeTraceId, activeSpanId, activeEventKey);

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

    const href = `/dashboard/projects/${projectId}/traces/${nextTraceId}?${params.toString()}`;
    beginNavigation(href);
    router.push(href);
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
    router.push(`${pathname}?${params.toString()}`);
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

  return (
    <div
      className={cn(
        !embedded && "space-y-6",
        embedded &&
          "h-full min-h-0 space-y-2 [&_.gap-4]:gap-2 [&_.px-4]:px-3 [&_.px-5]:px-3 [&_.py-3]:py-2 [&_.py-4]:py-2 [&_.p-5]:p-3 [&_.rounded-2xl]:rounded-md [&_.rounded-3xl]:rounded-lg [&_.shadow-sm]:shadow-none [&_pre]:text-xs",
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

            <div className="grid min-w-[300px] gap-3 sm:grid-cols-3">
              <StatCard label="Session traces" value={orderedTraces.length.toLocaleString()} />
              <StatCard label="Total duration" value={formatDuration(totalDuration)} />
              <StatCard label="Total tokens" value={totalTokens.toLocaleString()} />
            </div>
          </div>
        </section>
      ) : null}

      <section
        className={cn(
          "grid min-h-0",
           embedded && focusedPane === null && "h-[calc(100vh-64px)] grid-cols-[32%_minmax(0,1fr)_30%] px-0",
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
            {selectedView === "timeline" ? (
              <TimelineSection
                detail={activeDetail}
                activeSpanId={activeSpanId}
                onSelectSpan={(spanId) => activeTrace && pushToSelection(activeTrace.traceId, "span", spanId, "timeline")}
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
                <TraceView trace={activeTrace} detail={activeDetail} />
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
            title="Annotations"
            active={focusedPane === "annotations"}
            onToggle={() => toggleFocusedPane("annotations")}
          >
            <div className="p-2">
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
            </div>
          </PaneShell>
        )}
      </section>
    </div>
  );
}
