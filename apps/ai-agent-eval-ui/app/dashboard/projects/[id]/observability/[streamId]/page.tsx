"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "next/navigation";
import { Maximize2, Minimize2, Moon, Sun, X } from "lucide-react";

import { Button } from "@/components/ui/button";
import { LogsToolbar } from "@/components/observability/LogsToolbar";
import { ObservabilityTabs } from "@/components/observability/ObservabilityTabs";
import { SessionsTable } from "@/components/observability/SessionsTable";
import {
  SpanExecutionsTable,
  type SpanExecutionRow,
} from "@/components/observability/SpanExecutionsTable";
import { TraceTable } from "@/components/observability/TraceTable";
import {
  buildObservabilityStreams,
  fetchProjectObservabilityTraces,
  fetchTraceDetailsAndMetricsForTraces,
  filterTracesByStream,
  getProjectNameFromId,
} from "@/lib/api/dashboard";
import { TraceSessionInspector } from "@/components/observability/TraceSessionInspector";
import { DashboardSpan, TraceDetailMetrics, type DashboardTraceDetail } from "@/types/observability";

type TimeRange = "1h" | "24h" | "7d" | "30d" | "all";
type ViewMode = "all" | "high-span" | "tool-errors";
type ObservabilityTab = "logs" | "trends" | "agent-graph";
type LogsView = "sessions" | "traces" | "spans";
type InspectorFocus = "session" | "trace" | "span" | "event";
type InspectorView = "messages" | "timeline";
type InspectorTheme = "light" | "dark";
type InspectorSelection = {
  traceId: string;
  sessionId?: string;
  focus: InspectorFocus;
  spanId?: string | null;
  eventKey?: string | null;
  view: InspectorView;
};
type SessionColumnKey = "sessionId" | "traces" | "tokens" | "duration" | "firstMessage" | "lastActive";
type TraceColumnKey =
  | "index"
  | "time"
  | "traceId"
  | "sessionId"
  | "input"
  | "model"
  | "spans"
  | "duration"
  | "tokens"
  | "tools"
  | "status";
type SpanColumnKey =
  | "index"
  | "time"
  | "traceId"
  | "spanId"
  | "operation"
  | "toolCall"
  | "duration"
  | "status"
  | "details";
type LogsSearchColumn =
  | "all"
  | "sessionId"
  | "traces"
  | "tokens"
  | "duration"
  | "firstMessage"
  | "lastActive"
  | "time"
  | "traceId"
  | "input"
  | "model"
  | "spans"
  | "tools"
  | "status"
  | "spanId"
  | "operation"
  | "toolCall"
  | "details";

const rangeMsMap: Record<Exclude<TimeRange, "all">, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

const TOOL_KEY_PATTERN = /(tool|function|invoke|call|arg|input|output|name|error)/i;

function safeDateMs(value: string) {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function parseLogsView(value: string | null): LogsView {
  if (value === "traces" || value === "spans") {
    return value;
  }

  return "sessions";
}

function parseViewMode(value: string | null): ViewMode {
  if (value === "high-span" || value === "tool-errors") {
    return value;
  }

  return "all";
}

const TRACE_SEARCH_COLUMNS: LogsSearchColumn[] = [
  "all",
  "time",
  "traceId",
  "sessionId",
  "input",
  "model",
  "spans",
  "duration",
  "tokens",
  "tools",
  "status",
];

const SESSION_SEARCH_COLUMNS: LogsSearchColumn[] = [
  "all",
  "sessionId",
  "traces",
  "tokens",
  "duration",
  "firstMessage",
  "lastActive",
];

const SPAN_SEARCH_COLUMNS: LogsSearchColumn[] = [
  "all",
  "time",
  "traceId",
  "spanId",
  "operation",
  "toolCall",
  "duration",
  "status",
  "details",
];

const DEFAULT_SESSION_COLUMNS: Record<SessionColumnKey, boolean> = {
  sessionId: true,
  traces: true,
  tokens: true,
  duration: true,
  firstMessage: true,
  lastActive: true,
};

const DEFAULT_TRACE_COLUMNS: Record<TraceColumnKey, boolean> = {
  index: true,
  time: true,
  traceId: true,
  sessionId: true,
  input: true,
  model: true,
  spans: true,
  duration: true,
  tokens: true,
  tools: true,
  status: true,
};

const DEFAULT_SPAN_COLUMNS: Record<SpanColumnKey, boolean> = {
  index: true,
  time: true,
  traceId: true,
  spanId: true,
  operation: true,
  toolCall: true,
  duration: true,
  status: true,
  details: true,
};

function parseSearchColumn(value: string | null): LogsSearchColumn {
  if (!value) {
    return "all";
  }

  const allColumns = new Set<LogsSearchColumn>([
    ...TRACE_SEARCH_COLUMNS,
    ...SESSION_SEARCH_COLUMNS,
    ...SPAN_SEARCH_COLUMNS,
  ]);

  return allColumns.has(value as LogsSearchColumn) ? (value as LogsSearchColumn) : "all";
}

function normalizeSearchColumnForView(column: LogsSearchColumn, view: LogsView): LogsSearchColumn {
  const allowedColumns =
    view === "sessions"
      ? SESSION_SEARCH_COLUMNS
      : view === "traces"
        ? TRACE_SEARCH_COLUMNS
        : SPAN_SEARCH_COLUMNS;

  return allowedColumns.includes(column) ? column : "all";
}

function matchesSearch(raw: string, query: string) {
  if (!query.trim()) {
    return true;
  }

  return raw.toLowerCase().includes(query.toLowerCase().trim());
}

function formatDurationLabel(durationMs: number) {
  if (!Number.isFinite(durationMs) || durationMs <= 0) {
    return "0 ms";
  }

  if (durationMs < 1000) {
    return `${durationMs.toLocaleString()} ms`;
  }

  return `${(durationMs / 1000).toFixed(2)} s`;
}

function formatTimeLabel(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value;
  }

  return new Date(parsed).toLocaleString();
}

function formatToolsLabel(tools: string[]) {
  return tools.length > 0 ? tools.join(", ") : "No tools";
}

function toggleColumnState<T extends string>(current: Record<T, boolean>, column: T): Record<T, boolean> {
  const visibleCount = Object.values(current).filter(Boolean).length;

  if (current[column] && visibleCount <= 1) {
    return current;
  }

  return {
    ...current,
    [column]: !current[column],
  };
}

function getToolCallLabel(span: DashboardSpan) {
  const directName =
    span.attributes.toolName ??
    span.attributes.tool_name ??
    span.attributes.functionName ??
    span.attributes.function_name ??
    span.attributes.name;

  if (typeof directName === "string" && directName.trim().length > 0) {
    return directName;
  }

  for (const [key, value] of Object.entries(span.attributes)) {
    if (TOOL_KEY_PATTERN.test(key) && value.trim().length > 0) {
      return `${key}: ${value}`;
    }
  }

  for (const event of span.events) {
    if (TOOL_KEY_PATTERN.test(event.name)) {
      return event.name;
    }
  }

  return "No explicit tool call";
}

function getExecutionDetails(span: DashboardSpan) {
  const attributeDetails = Object.entries(span.attributes)
    .filter(([key, value]) => TOOL_KEY_PATTERN.test(key) || TOOL_KEY_PATTERN.test(value))
    .slice(0, 4)
    .map(([key, value]) => `${key}=${value}`);

  const eventDetails = span.events
    .filter((event) => TOOL_KEY_PATTERN.test(event.name))
    .slice(0, 3)
    .map((event) => `event=${event.name}`);

  const details = [...attributeDetails, ...eventDetails];
  return details.length > 0 ? details.join(" | ") : "No tool-call metadata found";
}

function inferSpanTime(span: DashboardSpan, traceCreatedAt: string) {
  if (span.startTimeUs > 0) {
    const epochMs = Math.floor(span.startTimeUs / 1000);
    if (epochMs > 0) {
      return new Date(epochMs).toISOString();
    }
  }

  return traceCreatedAt;
}

export default function ObservabilityLogsPage() {
  const params = useParams<{ id: string; streamId: string }>();
  const searchParams = useSearchParams();
  const logsViewParam = parseLogsView(searchParams.get("logsView"));
  const viewModeParam = parseViewMode(searchParams.get("viewMode"));
  const searchColumnParam = parseSearchColumn(searchParams.get("searchColumn"));
  const searchQueryParam = searchParams.get("searchQuery")?.trim() ?? "";
  const presetTraceSessionFilter = searchParams.get("traceSession")?.trim() ?? "";
  const presetTraceIdFilter = searchParams.get("traceId")?.trim() ?? "";
  const presetSpanTraceFilter = searchParams.get("spanTrace")?.trim() ?? "";
  const [traces, setTraces] = useState<Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>>(
    [],
  );
  const [detailMetricsByTraceId, setDetailMetricsByTraceId] = useState<Record<string, TraceDetailMetrics>>({});
  const [traceDetailsByTraceId, setTraceDetailsByTraceId] = useState<Record<string, DashboardTraceDetail>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let subscribed = true;

    async function loadTraces() {
      setLoading(true);
      setError(null);

      try {
        const data = await fetchProjectObservabilityTraces(params.id);
        const { detailMetricsByTraceId: detailMetrics, traceDetailsByTraceId: traceDetails } =
          await fetchTraceDetailsAndMetricsForTraces(data);
        if (!subscribed) {
          return;
        }

        setTraces(data);
        setDetailMetricsByTraceId(detailMetrics);
        setTraceDetailsByTraceId(traceDetails);
      } catch (loadError) {
        if (!subscribed) {
          return;
        }

        const message = loadError instanceof Error ? loadError.message : "Failed to load traces";
        setError(message);
        setDetailMetricsByTraceId({});
        setTraceDetailsByTraceId({});
      } finally {
        if (subscribed) {
          setLoading(false);
        }
      }
    }

    void loadTraces();

    return () => {
      subscribed = false;
    };
  }, [params.id]);

  const streams = useMemo(() => buildObservabilityStreams(traces), [traces]);
  const stream = useMemo(
    () => streams.find((candidate) => candidate.id === params.streamId),
    [params.streamId, streams],
  );
  const effectiveStreamId = params.streamId === "all-traces" ? "all-traces" : stream?.id ?? "all-traces";
  const tracesForStream = useMemo(
    () => filterTracesByStream(traces, effectiveStreamId),
    [effectiveStreamId, traces],
  );

  const tabParam = searchParams.get("tab");
  const activeTab: ObservabilityTab =
    tabParam === "trends" || tabParam === "agent-graph" ? tabParam : "logs";

  const [activeLogsView, setActiveLogsView] = useState<LogsView>(logsViewParam);
  const [viewMode, setViewMode] = useState<ViewMode>(viewModeParam);
  const [timeRange, setTimeRange] = useState<TimeRange>("all");
  const [searchQuery, setSearchQuery] = useState(searchQueryParam);
  const [searchColumn, setSearchColumn] = useState<LogsSearchColumn>(
    normalizeSearchColumnForView(searchColumnParam, logsViewParam),
  );
  const [visibleSessionColumns, setVisibleSessionColumns] =
    useState<Record<SessionColumnKey, boolean>>(DEFAULT_SESSION_COLUMNS);
  const [visibleTraceColumns, setVisibleTraceColumns] =
    useState<Record<TraceColumnKey, boolean>>(DEFAULT_TRACE_COLUMNS);
  const [visibleSpanColumns, setVisibleSpanColumns] =
    useState<Record<SpanColumnKey, boolean>>(DEFAULT_SPAN_COLUMNS);
  const [inspectorSelection, setInspectorSelection] = useState<InspectorSelection | null>(null);
  const [inspectorExpanded, setInspectorExpanded] = useState(false);
  const [inspectorWidth, setInspectorWidth] = useState(1240);
  const [inspectorTheme, setInspectorTheme] = useState<InspectorTheme>("light");

  useEffect(() => {
    const nextLogsView = parseLogsView(searchParams.get("logsView"));
    const nextViewMode = parseViewMode(searchParams.get("viewMode"));
    const nextSearchColumn = parseSearchColumn(searchParams.get("searchColumn"));
    const nextSearchQuery = searchParams.get("searchQuery")?.trim() ?? "";
    setActiveLogsView(nextLogsView);
    setViewMode(nextViewMode);
    setSearchColumn(normalizeSearchColumnForView(nextSearchColumn, nextLogsView));
    setSearchQuery(nextSearchQuery);
  }, [searchParams]);

  useEffect(() => {
    setSearchColumn((current) => normalizeSearchColumnForView(current, activeLogsView));
  }, [activeLogsView]);

  const filteredByRangeAndView = useMemo(() => {
    const now = Date.now();
    const rangeMs = timeRange === "all" ? null : rangeMsMap[timeRange];

    return tracesForStream.filter((trace) => {
      const createdAtMs = safeDateMs(trace.createdAt);
      const matchesRange = rangeMs === null ? true : now - createdAtMs <= rangeMs;

      if (!matchesRange) {
        return false;
      }

      const spanCount = detailMetricsByTraceId[trace.traceId]?.spanCount ?? trace.spanCount;

      if (viewMode === "high-span") {
        return spanCount >= 18;
      }

      if (viewMode === "tool-errors") {
        return trace.status === "error" || (trace.toolErrorRate ?? 0) > 0;
      }

      return true;
    });
  }, [detailMetricsByTraceId, timeRange, tracesForStream, viewMode]);

  const orderedTracesBase = useMemo(() => {
    return [...filteredByRangeAndView].sort(
      (left, right) => safeDateMs(right.createdAt) - safeDateMs(left.createdAt),
    );
  }, [filteredByRangeAndView]);

  const filteredTraceRows = useMemo(() => {
    return orderedTracesBase.filter((trace) => {
      const resolvedSessionId = detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId;
      const resolvedSpanCount = detailMetricsByTraceId[trace.traceId]?.spanCount ?? trace.spanCount;
      const searchableByColumn: Record<LogsSearchColumn, string> = {
        all: [
          trace.traceId,
          resolvedSessionId,
          trace.createdAt,
          formatTimeLabel(trace.createdAt),
          trace.input.prompt,
          trace.input.context,
          trace.model,
          resolvedSpanCount.toString(),
          trace.durationMs.toString(),
          formatDurationLabel(trace.durationMs),
          trace.totalTokens.toString(),
          formatToolsLabel(trace.toolCalls),
          trace.status,
          trace.output,
        ].join(" "),
        time: `${trace.createdAt} ${formatTimeLabel(trace.createdAt)}`,
        traceId: trace.traceId,
        sessionId: resolvedSessionId,
        input: `${trace.input.prompt} ${trace.input.context}`,
        model: trace.model,
        spans: `${resolvedSpanCount} ${resolvedSpanCount.toLocaleString()}`,
        duration: `${trace.durationMs} ${formatDurationLabel(trace.durationMs)}`,
        tokens: `${trace.totalTokens} ${trace.totalTokens.toLocaleString()}`,
        tools: formatToolsLabel(trace.toolCalls),
        status: trace.status,
        traces: "",
        firstMessage: "",
        lastActive: "",
        spanId: "",
        operation: "",
        toolCall: "",
        details: "",
      };

      return matchesSearch(searchableByColumn[searchColumn], searchQuery);
    });
  }, [detailMetricsByTraceId, orderedTracesBase, searchColumn, searchQuery]);

  const sessionRowsBase = useMemo(() => {
    const grouped = new Map<
      string,
      {
        sessionId: string;
        representativeTraceId: string;
        traces: number;
        tokens: number;
        durationMs: number;
        firstMessage: string;
        firstMessageMs: number;
        lastActive: string;
        lastActiveMs: number;
      }
    >();

    for (const trace of orderedTracesBase) {
      const sessionId = detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId;
      const createdAtMs = safeDateMs(trace.createdAt);
      const existing = grouped.get(sessionId);

      if (!existing) {
        grouped.set(sessionId, {
          sessionId,
          representativeTraceId: trace.traceId,
          traces: 1,
          tokens: trace.totalTokens,
          durationMs: trace.durationMs,
          firstMessage: trace.input.prompt,
          firstMessageMs: createdAtMs,
          lastActive: trace.createdAt,
          lastActiveMs: createdAtMs,
        });
        continue;
      }

      existing.traces += 1;
      existing.tokens += trace.totalTokens;
      existing.durationMs += trace.durationMs;

      if (createdAtMs > existing.lastActiveMs) {
        existing.representativeTraceId = trace.traceId;
        existing.lastActive = trace.createdAt;
        existing.lastActiveMs = createdAtMs;
      }

      if (createdAtMs < existing.firstMessageMs) {
        existing.firstMessage = trace.input.prompt;
        existing.firstMessageMs = createdAtMs;
      }
    }

    return Array.from(grouped.values())
      .sort((left, right) => right.lastActiveMs - left.lastActiveMs)
      .map(({ firstMessageMs: _firstMessageMs, lastActiveMs: _lastActiveMs, ...row }) => row);
  }, [detailMetricsByTraceId, orderedTracesBase]);

  const filteredSessionRows = useMemo(() => {
    return sessionRowsBase.filter((row) => {
      const searchableByColumn: Record<LogsSearchColumn, string> = {
        all: [
          row.sessionId,
          row.traces.toString(),
          row.tokens.toString(),
          row.durationMs.toString(),
          formatDurationLabel(row.durationMs),
          row.firstMessage,
          row.lastActive,
          formatTimeLabel(row.lastActive),
        ].join(" "),
        sessionId: row.sessionId,
        traces: `${row.traces} ${row.traces.toLocaleString()}`,
        tokens: `${row.tokens} ${row.tokens.toLocaleString()}`,
        duration: `${row.durationMs} ${formatDurationLabel(row.durationMs)}`,
        firstMessage: row.firstMessage,
        lastActive: `${row.lastActive} ${formatTimeLabel(row.lastActive)}`,
        time: "",
        traceId: "",
        input: "",
        model: "",
        spans: "",
        tools: "",
        status: "",
        spanId: "",
        operation: "",
        toolCall: "",
        details: "",
      };

      return matchesSearch(searchableByColumn[searchColumn], searchQuery);
    });
  }, [searchColumn, searchQuery, sessionRowsBase]);

  const spanRowsBase = useMemo<SpanExecutionRow[]>(() => {
    const rows: SpanExecutionRow[] = [];

    for (const trace of orderedTracesBase) {
      const detail = traceDetailsByTraceId[trace.traceId];

      if (!detail || detail.spans.length === 0) {
        continue;
      }

      for (const span of detail.spans) {
        rows.push({
          id: `${trace.traceId}-${span.spanId}`,
          traceId: trace.traceId,
          spanId: span.spanId,
          time: inferSpanTime(span, trace.createdAt),
          operation: span.operationName,
          toolCall: getToolCallLabel(span),
          durationMs: span.durationMs,
          status: span.status,
          details: getExecutionDetails(span),
        });
      }
    }

    return rows.sort((left, right) => safeDateMs(right.time) - safeDateMs(left.time));
  }, [orderedTracesBase, traceDetailsByTraceId]);

  const selectedInspectorTrace = useMemo(() => {
    if (!inspectorSelection) {
      return null;
    }

    return traces.find((trace) => trace.traceId === inspectorSelection.traceId) ?? null;
  }, [inspectorSelection, traces]);

  const selectedInspectorSessionId = useMemo(() => {
    if (!inspectorSelection || !selectedInspectorTrace) {
      return "";
    }

    return (
      inspectorSelection.sessionId ??
      detailMetricsByTraceId[selectedInspectorTrace.traceId]?.sessionId ??
      selectedInspectorTrace.sessionId
    );
  }, [detailMetricsByTraceId, inspectorSelection, selectedInspectorTrace]);

  const selectedInspectorTraces = useMemo(() => {
    if (!inspectorSelection || !selectedInspectorTrace) {
      return [];
    }

    const sessionTraces = traces.filter((trace) => {
      const sessionId = detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId;
      return sessionId === selectedInspectorSessionId;
    });

    return sessionTraces.length > 0 ? sessionTraces : [selectedInspectorTrace];
  }, [detailMetricsByTraceId, inspectorSelection, selectedInspectorSessionId, selectedInspectorTrace, traces]);

  function openTraceInspector(traceId: string, sessionId?: string, view: InspectorView = "messages") {
    setInspectorSelection({
      traceId,
      sessionId,
      focus: "trace",
      spanId: null,
      eventKey: null,
      view,
    });
  }

  function openSessionInspector(traceId: string, sessionId: string) {
    setInspectorSelection({
      traceId,
      sessionId,
      focus: "session",
      spanId: null,
      eventKey: null,
      view: "messages",
    });
  }

  function openSpanInspector(traceId: string, spanId: string) {
    const trace = traces.find((candidate) => candidate.traceId === traceId);
    setInspectorSelection({
      traceId,
      sessionId: trace ? detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId : undefined,
      focus: "span",
      spanId,
      eventKey: null,
      view: "timeline",
    });
  }

  function updateInspectorSelection(next: {
    traceId: string;
    focus: InspectorFocus;
    spanId?: string | null;
    eventKey?: string | null;
    view?: InspectorView;
  }) {
    const trace = traces.find((candidate) => candidate.traceId === next.traceId);
    setInspectorSelection((current) => ({
      traceId: next.traceId,
      sessionId:
        current?.sessionId ??
        (trace ? detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId : undefined),
      focus: next.focus,
      spanId: next.spanId ?? null,
      eventKey: next.eventKey ?? null,
      view: next.view ?? current?.view ?? "messages",
    }));
  }

  function startInspectorResize(event: ReactPointerEvent<HTMLDivElement>) {
    if (inspectorExpanded) {
      return;
    }

    event.preventDefault();
    const pointerId = event.pointerId;
    event.currentTarget.setPointerCapture(pointerId);

    function handleMove(moveEvent: PointerEvent) {
      const viewportWidth = window.innerWidth;
      const nextWidth = viewportWidth - moveEvent.clientX;
      const minWidth = Math.min(760, viewportWidth - 24);
      const maxWidth = Math.max(minWidth, viewportWidth - 48);
      setInspectorWidth(Math.min(maxWidth, Math.max(minWidth, nextWidth)));
    }

    function handleUp() {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    }

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
  }

  const filteredSpanRows = useMemo(() => {
    return spanRowsBase.filter((row) => {
      const searchableByColumn: Record<LogsSearchColumn, string> = {
        all: [
          row.traceId,
          row.spanId,
          row.time,
          formatTimeLabel(row.time),
          row.operation,
          row.toolCall,
          row.durationMs.toString(),
          formatDurationLabel(row.durationMs),
          row.status,
          row.details,
        ].join(" "),
        time: `${row.time} ${formatTimeLabel(row.time)}`,
        traceId: row.traceId,
        spanId: row.spanId,
        operation: row.operation,
        toolCall: row.toolCall,
        duration: `${row.durationMs} ${formatDurationLabel(row.durationMs)}`,
        status: row.status,
        details: row.details,
        sessionId: "",
        traces: "",
        tokens: "",
        firstMessage: "",
        lastActive: "",
        input: "",
        model: "",
        spans: "",
        tools: "",
      };

      return matchesSearch(searchableByColumn[searchColumn], searchQuery);
    });
  }, [searchColumn, searchQuery, spanRowsBase]);

  const hiddenSessionColumns = useMemo(
    () =>
      (Object.entries(visibleSessionColumns) as Array<[SessionColumnKey, boolean]>)
        .filter(([, visible]) => !visible)
        .map(([key]) => key),
    [visibleSessionColumns],
  );

  const hiddenTraceColumns = useMemo(
    () =>
      (Object.entries(visibleTraceColumns) as Array<[TraceColumnKey, boolean]>)
        .filter(([, visible]) => !visible)
        .map(([key]) => key),
    [visibleTraceColumns],
  );

  const hiddenSpanColumns = useMemo(
    () =>
      (Object.entries(visibleSpanColumns) as Array<[SpanColumnKey, boolean]>)
        .filter(([, visible]) => !visible)
        .map(([key]) => key),
    [visibleSpanColumns],
  );

  const columnVisibilityOptions = useMemo(() => {
    if (activeLogsView === "sessions") {
      return [
        { key: "sessionId", label: "Session", visible: visibleSessionColumns.sessionId },
        { key: "traces", label: "Traces", visible: visibleSessionColumns.traces },
        { key: "tokens", label: "Tokens", visible: visibleSessionColumns.tokens },
        { key: "duration", label: "Duration", visible: visibleSessionColumns.duration },
        { key: "firstMessage", label: "First message", visible: visibleSessionColumns.firstMessage },
        { key: "lastActive", label: "Last active", visible: visibleSessionColumns.lastActive },
      ];
    }

    if (activeLogsView === "traces") {
      return [
        { key: "index", label: "#", visible: visibleTraceColumns.index },
        { key: "time", label: "Time", visible: visibleTraceColumns.time },
        { key: "traceId", label: "Trace ID", visible: visibleTraceColumns.traceId },
        { key: "sessionId", label: "Session", visible: visibleTraceColumns.sessionId },
        { key: "input", label: "Input", visible: visibleTraceColumns.input },
        { key: "model", label: "Model", visible: visibleTraceColumns.model },
        { key: "spans", label: "Spans", visible: visibleTraceColumns.spans },
        { key: "duration", label: "Duration", visible: visibleTraceColumns.duration },
        { key: "tokens", label: "Tokens", visible: visibleTraceColumns.tokens },
        { key: "tools", label: "Tools", visible: visibleTraceColumns.tools },
        { key: "status", label: "Status", visible: visibleTraceColumns.status },
      ];
    }

    return [
      { key: "index", label: "#", visible: visibleSpanColumns.index },
      { key: "time", label: "Time", visible: visibleSpanColumns.time },
      { key: "traceId", label: "Trace ID", visible: visibleSpanColumns.traceId },
      { key: "spanId", label: "Span ID", visible: visibleSpanColumns.spanId },
      { key: "operation", label: "Operation", visible: visibleSpanColumns.operation },
      { key: "toolCall", label: "Tool call", visible: visibleSpanColumns.toolCall },
      { key: "duration", label: "Duration", visible: visibleSpanColumns.duration },
      { key: "status", label: "Status", visible: visibleSpanColumns.status },
      { key: "details", label: "Details", visible: visibleSpanColumns.details },
    ];
  }, [activeLogsView, visibleSessionColumns, visibleSpanColumns, visibleTraceColumns]);

  return (
    <div className="space-y-5">
      <ObservabilityTabs projectId={params.id} streamId={effectiveStreamId} activeTab={activeTab} />

      {error ? (
        <section className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Failed to load traces from backend. {error}
        </section>
      ) : null}

      {loading ? (
        <section className="rounded-xl border border-gray-200 bg-white p-4 text-sm text-gray-600 shadow-sm">
          Loading observability traces from backend...
        </section>
      ) : null}

      {activeTab === "logs" && (
        <>
          <LogsToolbar
            activeLogsView={activeLogsView}
            viewMode={viewMode}
            timeRange={timeRange}
            searchQuery={searchQuery}
            searchColumn={searchColumn}
            sessionCount={filteredSessionRows.length}
            traceCount={filteredTraceRows.length}
            spanCount={filteredSpanRows.length}
            columnVisibilityOptions={columnVisibilityOptions}
            onLogsViewChange={setActiveLogsView}
            onViewModeChange={setViewMode}
            onTimeRangeChange={setTimeRange}
            onSearchQueryChange={setSearchQuery}
            onSearchColumnChange={(value) =>
              setSearchColumn(normalizeSearchColumnForView(parseSearchColumn(value), activeLogsView))
            }
            onToggleColumnVisibility={(columnKey) => {
              if (activeLogsView === "sessions") {
                setVisibleSessionColumns((current) =>
                  toggleColumnState(current, columnKey as SessionColumnKey),
                );
                return;
              }

              if (activeLogsView === "traces") {
                setVisibleTraceColumns((current) =>
                  toggleColumnState(current, columnKey as TraceColumnKey),
                );
                return;
              }

              setVisibleSpanColumns((current) => toggleColumnState(current, columnKey as SpanColumnKey));
            }}
          />

          {activeLogsView === "sessions" ? (
            <SessionsTable
              rows={filteredSessionRows}
              projectId={params.id}
              streamId={effectiveStreamId}
              hiddenColumns={hiddenSessionColumns}
              onSelectSession={(row) => openSessionInspector(row.representativeTraceId, row.sessionId)}
            />
          ) : null}

          {activeLogsView === "traces" ? (
            <TraceTable
              rows={filteredTraceRows}
              projectId={params.id}
              streamId={effectiveStreamId}
              detailMetricsByTraceId={detailMetricsByTraceId}
              initialSessionFilter={presetTraceSessionFilter}
              initialTraceIdFilter={presetTraceIdFilter}
              hiddenColumns={hiddenTraceColumns}
              onSelectTrace={(row) => openTraceInspector(row.traceId, row.resolvedSessionId)}
            />
          ) : null}

          {activeLogsView === "spans" ? (
            <SpanExecutionsTable
              rows={filteredSpanRows}
              projectId={params.id}
              streamId={effectiveStreamId}
              initialTraceFilter={presetSpanTraceFilter}
              hiddenColumns={hiddenSpanColumns}
              onSelectSpan={(row) => openSpanInspector(row.traceId, row.spanId)}
            />
          ) : null}
        </>
      )}

      {inspectorSelection && selectedInspectorTrace ? (
        <div className={inspectorExpanded ? "pointer-events-none fixed inset-0 z-50" : "pointer-events-none fixed inset-y-0 right-0 z-50"}>
          <aside
            className={
              inspectorExpanded
                ? inspectorTheme === "dark"
                  ? "pointer-events-auto absolute inset-0 bg-[#0d0d0e]"
                  : "pointer-events-auto absolute inset-0 bg-gray-50"
                : inspectorTheme === "dark"
                  ? "pointer-events-auto absolute inset-y-0 right-0 border-l border-neutral-800 bg-[#0d0d0e]"
                  : "pointer-events-auto absolute inset-y-0 right-0 border-l border-gray-200 bg-gray-50"
            }
            style={inspectorExpanded ? undefined : { width: `${inspectorWidth}px`, maxWidth: "calc(100vw - 24px)" }}
            onClick={(event) => event.stopPropagation()}
          >
            {!inspectorExpanded ? (
              <div
                role="separator"
                aria-orientation="vertical"
                title="Drag to resize"
                onPointerDown={startInspectorResize}
                className={
                  inspectorTheme === "dark"
                    ? "absolute inset-y-0 left-0 z-20 w-2 cursor-col-resize border-l border-neutral-700 bg-neutral-900/80 hover:bg-neutral-700"
                    : "absolute inset-y-0 left-0 z-20 w-2 cursor-col-resize border-l border-gray-300 bg-gray-200/80 hover:bg-gray-300"
                }
              />
            ) : null}

            <div
              className={
                inspectorTheme === "dark"
                  ? "flex h-12 items-center justify-between border-b border-neutral-800 bg-[#101113] px-4 pl-5"
                  : "flex h-12 items-center justify-between border-b border-gray-200 bg-white px-4 pl-5"
              }
            >
              <div className="min-w-0">
                <p className={inspectorTheme === "dark" ? "text-[10px] font-semibold uppercase tracking-[0.18em] text-neutral-500" : "text-[10px] font-semibold uppercase tracking-[0.18em] text-gray-500"}>
                  {inspectorSelection.focus === "session" ? "Session inspector" : "Trace inspector"}
                </p>
                <p className={inspectorTheme === "dark" ? "truncate text-sm font-semibold text-neutral-100" : "truncate text-sm font-semibold text-gray-900"}>
                  {inspectorSelection.focus === "session" ? selectedInspectorSessionId : inspectorSelection.traceId}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={
                    inspectorTheme === "dark"
                      ? "h-8 rounded-md border-neutral-700 bg-neutral-900 px-3 text-neutral-200 hover:bg-neutral-800"
                      : "h-8 rounded-md border-gray-200 bg-white px-3 text-gray-700 hover:bg-gray-50"
                  }
                  onClick={() => setInspectorTheme((current) => (current === "dark" ? "light" : "dark"))}
                >
                  {inspectorTheme === "dark" ? <Sun className="mr-2 h-4 w-4" /> : <Moon className="mr-2 h-4 w-4" />}
                  {inspectorTheme === "dark" ? "Light" : "Dark"}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className={
                    inspectorTheme === "dark"
                      ? "h-8 rounded-md border-neutral-700 bg-neutral-900 px-3 text-neutral-200 hover:bg-neutral-800"
                      : "h-8 rounded-md border-gray-200 bg-white px-3 text-gray-700 hover:bg-gray-50"
                  }
                  onClick={() => setInspectorExpanded((current) => !current)}
                >
                  {inspectorExpanded ? <Minimize2 className="mr-2 h-4 w-4" /> : <Maximize2 className="mr-2 h-4 w-4" />}
                  {inspectorExpanded ? "Collapse" : "Expand"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className={
                    inspectorTheme === "dark"
                      ? "h-8 w-8 rounded-md text-neutral-300 hover:bg-neutral-800 hover:text-neutral-100"
                      : "h-8 w-8 rounded-md text-gray-500 hover:bg-gray-100 hover:text-gray-900"
                  }
                  onClick={() => setInspectorSelection(null)}
                  aria-label="Close inspector"
                >
                  <X className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <TraceSessionInspector
              projectId={params.id}
              projectName={getProjectNameFromId(params.id)}
              sessionId={selectedInspectorSessionId}
              traces={selectedInspectorTraces}
              traceDetailsByTraceId={traceDetailsByTraceId}
              activeTraceId={inspectorSelection.traceId}
              activeSpanId={inspectorSelection.spanId}
              activeEventKey={inspectorSelection.eventKey}
              focus={inspectorSelection.focus}
              view={inspectorSelection.view}
              embedded
              theme={inspectorTheme}
              onSelectionChange={updateInspectorSelection}
            />
          </aside>
        </div>
      ) : null}

      {activeTab === "trends" && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900">Trends</h2>
          <p className="mt-2 text-sm text-gray-600">This tab is intentionally empty for now.</p>
          <p className="mt-1 text-sm text-gray-500">
            {tracesForStream.length > 0
              ? "Trace data is loaded, but trend visualizations are disabled until a backend trend endpoint is added."
              : "No traces loaded yet."}
          </p>
        </section>
      )}

      {activeTab === "agent-graph" && (
        <section className="rounded-xl border border-gray-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-gray-900">Agent Graph</h2>
          <p className="mt-2 text-sm text-gray-600">Mock graph nodes were removed.</p>
          <p className="mt-1 text-sm text-gray-500">
            {tracesForStream.length > 0
              ? "Trace data is available, but graph rendering is disabled until backend graph relationships are provided."
              : "No traces loaded yet."}
          </p>
        </section>
      )}
    </div>
  );
}
