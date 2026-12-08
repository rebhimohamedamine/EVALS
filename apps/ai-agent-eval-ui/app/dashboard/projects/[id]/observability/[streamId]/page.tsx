"use client";

import type { PointerEvent as ReactPointerEvent } from "react";
import { useDeferredValue, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Settings2 } from "lucide-react";

import { MetricConfigurationDrawer } from "@/components/integrations/MetricConfigurationDrawer";
import { EviContextBridge } from "@/components/evi/EviContextBridge";
import { PageLoadingSkeleton } from "@/components/progress/PageLoadingSkeleton";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { Button } from "@/components/ui/button";
import type { EviCurrentUIContext, EviEntityRef } from "@/types/evi";
import {
  LogsToolbar,
  type ExportColumnOption,
  type ExportFormat,
  type ObservabilityMetricName,
} from "@/components/observability/LogsToolbar";
import type {
  MetricResultColumn,
  MetricResultValues,
} from "@/components/observability/metric-results";
import { ObservabilityTabs } from "@/components/observability/ObservabilityTabs";
import { SessionsTable } from "@/components/observability/SessionsTable";
import {
  SpanExecutionsTable,
  type SpanExecutionRow,
} from "@/components/observability/SpanExecutionsTable";
import { TraceTable } from "@/components/observability/TraceTable";
const TrendsView = dynamic(
  () => import("@/components/observability/TrendsView").then((module) => module.TrendsView),
  { ssr: false },
);
const AgentGraphView = dynamic(
  () => import("@/components/observability/AgentGraphView").then((module) => module.AgentGraphView),
  { ssr: false },
);
const AlertsView = dynamic(
  () => import("@/components/observability/AlertsView").then((module) => module.AlertsView),
  { ssr: false },
);
const TraceSessionInspector = dynamic(
  () =>
    import("@/components/observability/TraceSessionInspector").then(
      (module) => module.TraceSessionInspector,
    ),
  { ssr: false },
);
import {
  buildObservabilityStreams,
  extractToolNamesFromDetail,
  fetchAllDashboardProjectSpans,
  fetchAllProjectObservabilityTraces,
  fetchTraceDetailsAndMetricsForTraces,
  filterTracesByStream,
  getProjectNameFromId,
} from "@/lib/api/dashboard";
import type { DashboardProjectSpanListItem } from "@/types/observability";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import {
  addExamplesToDataset,
  computeObservabilityMetrics,
  createLLMMetricRun,
  createEvalDataset,
  estimateLLMMetricRun,
  fetchEvalDatasets,
  fetchLLMJudgeIntegrations,
  fetchLLMMetricRun,
  fetchObservabilityMetricResults,
  type LLMJudgeIntegration,
  type LLMMetricRunInput,
} from "@/lib/api/evaluation";
import { DashboardSpan, TraceDetailMetrics, type DashboardTraceDetail } from "@/types/observability";
import type { EvalDataset } from "@/types/evaluation";

type TimeRange = "1h" | "24h" | "7d" | "30d" | "all";
type ViewMode = "all" | "high-span" | "tool-errors";
type ObservabilityTab = "logs" | "trends" | "agent-graph" | "alerts";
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
  layout?: "conversation" | "full";
};

const CONVERSATION_PANEL_WIDTH_RATIO = 0.75;

function getConversationPanelWidth(viewportWidth = typeof window !== "undefined" ? window.innerWidth : 1280) {
  return Math.round(viewportWidth * CONVERSATION_PANEL_WIDTH_RATIO);
}

const observabilityTraceRequests = new Map<
  string,
  ReturnType<typeof fetchAllProjectObservabilityTraces>
>();

const DETAIL_ENRICHMENT_LIMIT = 100;
const MAX_METRIC_COMPUTE_TARGETS = 100;
const SSE_REFETCH_DEBOUNCE_MS = 3_000;

function fetchProjectObservabilityTracesOnce(projectId: string) {
  const existing = observabilityTraceRequests.get(projectId);
  if (existing) return existing;

  const request = fetchAllProjectObservabilityTraces(projectId);
  observabilityTraceRequests.set(projectId, request);
  const clearRequest = () => {
    if (observabilityTraceRequests.get(projectId) === request) {
      observabilityTraceRequests.delete(projectId);
    }
  };
  void request.then(clearRequest, clearRequest);
  return request;
}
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
  const router = useRouter();
  const searchParams = useSearchParams();
  const {
    enqueueJobs,
    failOperation,
    finishOperation,
    isBatchCancelled,
    setBatchStatus,
    setJobStatus,
    startOperation,
  } = useProgressJobs();
  const logsViewParam = parseLogsView(searchParams.get("logsView"));
  const viewModeParam = parseViewMode(searchParams.get("viewMode"));
  const searchColumnParam = parseSearchColumn(searchParams.get("searchColumn"));
  const searchQueryParam = searchParams.get("searchQuery")?.trim() ?? "";
  const presetTraceSessionFilter = searchParams.get("traceSession")?.trim() ?? "";
  const presetTraceIdFilter = searchParams.get("traceId")?.trim() ?? "";
  const presetSpanTraceFilter = searchParams.get("spanTrace")?.trim() ?? "";
  const [traces, setTraces] = useState<Awaited<ReturnType<typeof fetchAllProjectObservabilityTraces>>>(
    [],
  );
  const [detailMetricsByTraceId, setDetailMetricsByTraceId] = useState<Record<string, TraceDetailMetrics>>({});
  const [traceDetailsByTraceId, setTraceDetailsByTraceId] = useState<Record<string, DashboardTraceDetail>>({});
  const [projectSpans, setProjectSpans] = useState<DashboardProjectSpanListItem[]>([]);
  const [projectSpanTotal, setProjectSpanTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let subscribed = true;

    async function loadTraces() {
      const operationId = startOperation({
        title: "Loading traces",
        label: "Traces",
        dedupeKey: `loading-traces:${params.id}`,
      });
      setLoading(true);
      setError(null);

      try {
        const data = await fetchProjectObservabilityTracesOnce(params.id);
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }

        setTraces(data);
        finishOperation(operationId);

        void fetchAllDashboardProjectSpans(params.id, { lookback: "all" })
          .then((result) => {
            if (!subscribed) return;
            setProjectSpans(result.spans);
            setProjectSpanTotal(result.total);
          })
          .catch(() => {
            // Keep the toolbar on the uncapped trace/API totals.
          });

        void fetchTraceDetailsAndMetricsForTraces(data.slice(0, DETAIL_ENRICHMENT_LIMIT))
          .then(
            ({
              detailMetricsByTraceId: detailMetrics,
              traceDetailsByTraceId: traceDetails,
            }) => {
              if (!subscribed) return;
              setDetailMetricsByTraceId(detailMetrics);
              setTraceDetailsByTraceId(traceDetails);
            },
          )
          .catch(() => {
            // Base trace data remains usable when optional detail enrichment fails.
          });
      } catch (loadError) {
        if (!subscribed) {
          finishOperation(operationId);
          return;
        }

        const message = loadError instanceof Error ? loadError.message : "Failed to load traces";
        setError(message);
        setDetailMetricsByTraceId({});
        setTraceDetailsByTraceId({});
        failOperation(operationId, "Traces could not be loaded.");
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
  }, [
    failOperation,
    finishOperation,
    params.id,
    reloadTick,
    startOperation,
  ]);

  useEffect(() => {
    const sseRefetchTimer = { current: null as number | null };

    const unsubscribe = subscribeDashboardStream({
      projectId: params.id,
      onEvent: (event) => {
        if (event.type !== "trace.completed") return;
        if (sseRefetchTimer.current !== null) {
          window.clearTimeout(sseRefetchTimer.current);
        }
        sseRefetchTimer.current = window.setTimeout(() => {
          observabilityTraceRequests.delete(params.id);
          void fetchAllProjectObservabilityTraces(params.id).then((data) => {
            setTraces(data);
          });
          void fetchAllDashboardProjectSpans(params.id, { lookback: "all" })
            .then((result) => {
              setProjectSpans(result.spans);
              setProjectSpanTotal(result.total);
            })
            .catch(() => {
              // Trace counts still refresh; leave the last successful span page in place.
            });
        }, SSE_REFETCH_DEBOUNCE_MS);
      },
    });
    return () => {
      if (sseRefetchTimer.current !== null) {
        window.clearTimeout(sseRefetchTimer.current);
      }
      unsubscribe();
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
  const tabFromUrl: ObservabilityTab =
    tabParam === "trends" ||
    tabParam === "agent-graph" ||
    tabParam === "alerts"
      ? tabParam
      : "logs";
  const [activeTab, setActiveTab] = useState<ObservabilityTab>(tabFromUrl);
  const deferredTab = useDeferredValue(activeTab);
  const tabContentPending = deferredTab !== activeTab;

  const [activeLogsView, setActiveLogsView] = useState<LogsView>(logsViewParam);
  const [viewMode, setViewMode] = useState<ViewMode>(viewModeParam);
  const [timeRange, setTimeRange] = useState<TimeRange>("all");
  const [searchQuery, setSearchQuery] = useState(searchQueryParam);
  const deferredSearchQuery = useDeferredValue(searchQuery);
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
  const [inspectorWidth, setInspectorWidth] = useState(() => getConversationPanelWidth());
  const [inspectorTheme, setInspectorTheme] = useState<InspectorTheme>("light");
  const [selectedSessionIds, setSelectedSessionIds] = useState<Set<string>>(new Set());
  const [selectedTraceIds, setSelectedTraceIds] = useState<Set<string>>(new Set());
  const [selectedSpanIds, setSelectedSpanIds] = useState<Set<string>>(new Set());
  const [selectionAction, setSelectionAction] = useState<"dataset" | "export" | "evaluate" | null>(
    null,
  );
  const [selectionMessage, setSelectionMessage] = useState<string | null>(null);
  const [datasets, setDatasets] = useState<EvalDataset[]>([]);
  const [datasetsLoading, setDatasetsLoading] = useState(false);
  const [datasetsLoaded, setDatasetsLoaded] = useState(false);
  const [metricsComputing, setMetricsComputing] = useState(false);
  const [expandCells, setExpandCells] = useState(false);
  const [llmIntegrations, setLlmIntegrations] = useState<LLMJudgeIntegration[]>([]);
  const [metricConfigurationOpen, setMetricConfigurationOpen] = useState(false);
  const [metricColumnsByView, setMetricColumnsByView] = useState<
    Record<LogsView, MetricResultColumn[]>
  >({ sessions: [], traces: [], spans: [] });
  const [metricValuesByView, setMetricValuesByView] = useState<
    Record<LogsView, MetricResultValues>
  >({ sessions: {}, traces: {}, spans: {} });

  useEffect(() => {
    setActiveTab((current) => (current === tabFromUrl ? current : tabFromUrl));
  }, [tabFromUrl]);

  function selectObservabilityTab(tab: ObservabilityTab) {
    setActiveTab(tab);
    const href =
      tab === "logs"
        ? `/dashboard/projects/${encodeURIComponent(params.id)}/observability/${encodeURIComponent(effectiveStreamId)}`
        : `/dashboard/projects/${encodeURIComponent(params.id)}/observability/${encodeURIComponent(effectiveStreamId)}?tab=${encodeURIComponent(tab)}`;
    router.replace(href, { scroll: false });
  }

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

  useEffect(() => {
    let active = true;
    fetchLLMJudgeIntegrations(params.id)
      .then((rows) => {
        if (active) setLlmIntegrations(rows);
      })
      .catch(() => {
        if (active) setLlmIntegrations([]);
      });
    return () => {
      active = false;
    };
  }, [params.id]);

  useEffect(() => {
    let active = true;
    Promise.all(
      (["session", "trace", "span"] as const).map(async (level) => ({
        level,
        results: await fetchObservabilityMetricResults(params.id, level),
      })),
    )
      .then((groups) => {
        if (!active) return;
        const nextColumns: Record<LogsView, MetricResultColumn[]> = {
          sessions: [],
          traces: [],
          spans: [],
        };
        const nextValues: Record<LogsView, MetricResultValues> = {
          sessions: {},
          traces: {},
          spans: {},
        };
        for (const group of groups) {
          const view: LogsView =
            group.level === "session"
              ? "sessions"
              : group.level === "trace"
                ? "traces"
                : "spans";
          const metricNames = new Set<string>();
          for (const result of group.results) {
            nextValues[view][result.entityId] = Object.fromEntries(
              result.metrics.map((metric) => {
                metricNames.add(metric.metric);
                return [metric.metric, metricResultValue(metric, view)];
              }),
            );
          }
          nextColumns[view] = Array.from(metricNames).map((metric) => ({
            key: metric,
            label: metricLabel(metric),
          }));
        }
        setMetricColumnsByView(nextColumns);
        setMetricValuesByView(nextValues);
      })
      .catch(() => {
        // Keep the tables usable if persisted metrics cannot be loaded.
      });
    return () => {
      active = false;
    };
  }, [params.id]);

  const activeSelection =
    activeLogsView === "sessions"
      ? selectedSessionIds
      : activeLogsView === "traces"
        ? selectedTraceIds
        : selectedSpanIds;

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
    return [...filteredByRangeAndView]
      .map((trace) => {
        const detail = traceDetailsByTraceId[trace.traceId];
        if (!detail || trace.toolCalls.length > 0) return trace;
        const toolsFromSpans = extractToolNamesFromDetail(detail);
        if (toolsFromSpans.length === 0) return trace;
        return { ...trace, toolCalls: toolsFromSpans };
      })
      .sort((left, right) => safeDateMs(right.createdAt) - safeDateMs(left.createdAt));
  }, [filteredByRangeAndView, traceDetailsByTraceId]);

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

      return matchesSearch(searchableByColumn[searchColumn], deferredSearchQuery);
    });
  }, [deferredSearchQuery, detailMetricsByTraceId, orderedTracesBase, searchColumn]);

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
        lastMessage: string;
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
          lastMessage: trace.output,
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
        existing.lastMessage = trace.output;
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

      return matchesSearch(searchableByColumn[searchColumn], deferredSearchQuery);
    });
  }, [deferredSearchQuery, searchColumn, sessionRowsBase]);

  const spanRowsBase = useMemo<SpanExecutionRow[]>(() => {
    const visibleTraceIds = new Set(orderedTracesBase.map((trace) => trace.traceId));
    const rows: SpanExecutionRow[] = [];

    for (const span of projectSpans) {
      if (!visibleTraceIds.has(span.traceId)) {
        continue;
      }

      rows.push({
        id: `${span.traceId}-${span.spanId}`,
        traceId: span.traceId,
        spanId: span.spanId,
        time: span.startedAt,
        operation: span.operationName,
        toolCall: span.operationName.startsWith("tool.")
          ? span.operationName.slice("tool.".length)
          : span.operationName.includes("tool")
            ? span.operationName
            : "",
        durationMs: span.durationMs,
        status: span.status,
        details: span.operationName,
      });
    }

    if (rows.length > 0) {
      return rows.sort((left, right) => safeDateMs(right.time) - safeDateMs(left.time));
    }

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
  }, [orderedTracesBase, projectSpans, traceDetailsByTraceId]);

  const aggregateSpanCount = useMemo(
    () => filteredTraceRows.reduce((total, trace) => total + trace.spanCount, 0),
    [filteredTraceRows],
  );
  const displayedSpanCount = Math.max(projectSpanTotal, aggregateSpanCount);

  const eviUiContext = useMemo<EviCurrentUIContext | null>(() => {
    if (!params.id) return null;

    const selection: EviEntityRef[] =
      activeLogsView === "traces"
        ? Array.from(selectedTraceIds).map((id) => ({ type: "trace" as const, id }))
        : activeLogsView === "spans"
          ? Array.from(selectedSpanIds).flatMap((id) => {
              const row = spanRowsBase.find((span) => span.id === id);
              if (!row) return [];
              return [
                {
                  type: "span" as const,
                  id: row.spanId,
                  trace_id: row.traceId,
                },
              ];
            })
          : Array.from(selectedSessionIds).map((id) => ({
              type: "session" as const,
              id,
            }));

    const focus =
      inspectorSelection?.traceId
        ? inspectorSelection.spanId
          ? {
              type: "span" as const,
              id: inspectorSelection.spanId,
              trace_id: inspectorSelection.traceId,
            }
          : { type: "trace" as const, id: inspectorSelection.traceId }
        : selection[0];

    const rangeMs = timeRange === "all" ? null : rangeMsMap[timeRange];
    const now = Date.now();

    return {
      schema_version: "1.0",
      captured_at: new Date().toISOString(),
      route: "observability.logs",
      project_id: params.id,
      stream_id: effectiveStreamId,
      focus,
      selection: selection.slice(0, 50),
      search_query: deferredSearchQuery || undefined,
      workspace: { tab: activeLogsView },
      time_range: rangeMs
        ? {
            from: new Date(now - rangeMs).toISOString(),
            to: new Date(now).toISOString(),
          }
        : undefined,
      filters: {
        logs_view: activeLogsView,
        view_mode: viewMode,
        time_range: timeRange,
        search_column: searchColumn,
      },
      visible_summary: {
        trace_count: filteredTraceRows.length,
        error_rate:
          filteredTraceRows.length === 0
            ? 0
            : filteredTraceRows.filter((row) => row.status === "error").length /
              filteredTraceRows.length,
        avg_latency_ms:
          filteredTraceRows.length === 0
            ? 0
            : Math.round(
                filteredTraceRows.reduce((sum, row) => sum + row.durationMs, 0) /
                  filteredTraceRows.length,
              ),
      },
      rendered_hints: {
        page_title: `Logs · ${activeLogsView}`,
        primary_label: `${filteredTraceRows.length} traces · range=${timeRange}`,
      },
    };
  }, [
    activeLogsView,
    deferredSearchQuery,
    effectiveStreamId,
    filteredTraceRows,
    inspectorSelection,
    params.id,
    searchColumn,
    selectedSessionIds,
    selectedSpanIds,
    selectedTraceIds,
    spanRowsBase,
    timeRange,
    viewMode,
  ]);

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
    const trace = traces.find((candidate) => candidate.traceId === traceId);
    const resolvedSessionId =
      sessionId ??
      (trace ? detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId : undefined);
    setInspectorSelection({
      traceId,
      sessionId: resolvedSessionId,
      focus: "trace",
      spanId: null,
      eventKey: null,
      view,
      layout: "full",
    });
    setInspectorWidth(getConversationPanelWidth());
  }

  function openSessionInspector(traceId: string, sessionId: string) {
    setInspectorSelection({
      traceId,
      sessionId,
      focus: "session",
      spanId: null,
      eventKey: null,
      view: "messages",
      layout: "conversation",
    });
    setInspectorWidth(getConversationPanelWidth());
  }

  function openSpanInspector(traceId: string, spanId: string) {
    const trace = traces.find((candidate) => candidate.traceId === traceId);
    const sessionId = trace
      ? detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId
      : undefined;
    setInspectorSelection({
      traceId,
      sessionId,
      focus: "span",
      spanId,
      eventKey: null,
      view: "timeline",
      layout: "full",
    });
    setInspectorWidth(1240);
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
      layout: current?.layout ?? "full",
    }));
  }

  const isConversationPanelOpen =
    inspectorSelection !== null &&
    inspectorSelection.layout === "conversation" &&
    inspectorSelection.focus !== "span" &&
    inspectorSelection.view !== "timeline";

  const activeInspectorSessionId = isConversationPanelOpen ? selectedInspectorSessionId : null;

  const showInspectorBackdrop =
    inspectorSelection !== null && selectedInspectorTrace !== null && !inspectorExpanded;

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
      const isConversation = inspectorSelection?.layout === "conversation";
      const minWidth = Math.min(isConversation ? Math.round(viewportWidth * 0.4) : 760, viewportWidth - 24);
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

      return matchesSearch(searchableByColumn[searchColumn], deferredSearchQuery);
    });
  }, [deferredSearchQuery, searchColumn, spanRowsBase]);

  const selectedRows = useMemo(() => {
    if (activeLogsView === "sessions") {
      return sessionRowsBase.filter((row) => selectedSessionIds.has(row.sessionId));
    }

    if (activeLogsView === "traces") {
      return orderedTracesBase.filter((row) => selectedTraceIds.has(row.traceId));
    }

    return spanRowsBase.filter((row) => selectedSpanIds.has(row.id));
  }, [
    activeLogsView,
    orderedTracesBase,
    sessionRowsBase,
    selectedSessionIds,
    selectedSpanIds,
    selectedTraceIds,
    spanRowsBase,
  ]);

  const selectedActionTraces = useMemo(() => {
    const traceIds = new Set<string>();

    if (activeLogsView === "sessions") {
      for (const trace of traces) {
        const sessionId = detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId;
        if (selectedSessionIds.has(sessionId)) traceIds.add(trace.traceId);
      }
    } else if (activeLogsView === "traces") {
      selectedTraceIds.forEach((traceId) => traceIds.add(traceId));
    } else {
      for (const span of spanRowsBase) {
        if (selectedSpanIds.has(span.id)) traceIds.add(span.traceId);
      }
    }

    return traces.filter((trace) => traceIds.has(trace.traceId));
  }, [
    activeLogsView,
    detailMetricsByTraceId,
    selectedSessionIds,
    selectedSpanIds,
    selectedTraceIds,
    spanRowsBase,
    traces,
  ]);

  function clearSelection() {
    setSelectedSessionIds(new Set());
    setSelectedTraceIds(new Set());
    setSelectedSpanIds(new Set());
    setSelectionMessage(null);
  }

  function getExportValue(row: unknown, column: string): unknown {
    const record = row as Record<string, unknown>;

    if (activeLogsView === "traces") {
      const input = record["input"] as { prompt?: string; context?: string } | undefined;
      if (column === "input") return input?.prompt ?? "";
      if (column === "context") return input?.context ?? "";
      if (column === "sessionId") {
        const traceId = String(record["traceId"] ?? "");
        return (
          detailMetricsByTraceId[traceId]?.sessionId ??
          record["sessionId"] ??
          ""
        );
      }
      if (column === "spans") {
        const traceId = String(record["traceId"] ?? "");
        return detailMetricsByTraceId[traceId]?.spanCount ?? record["spanCount"] ?? 0;
      }
      if (column === "tools") {
        return Array.isArray(record["toolCalls"]) ? record["toolCalls"].join(", ") : "";
      }
      if (column === "time") return record["createdAt"] ?? "";
      if (column === "duration") return record["durationMs"] ?? 0;
      if (column === "tokens") return record["totalTokens"] ?? 0;
    }

    if (activeLogsView === "sessions") {
      if (column === "duration") return record["durationMs"] ?? 0;
    }

    if (activeLogsView === "spans") {
      if (column === "duration") return record["durationMs"] ?? 0;
    }

    return record[column] ?? "";
  }

  function csvCell(value: unknown) {
    const text =
      typeof value === "string"
        ? value
        : value === null || value === undefined
          ? ""
          : JSON.stringify(value);
    return `"${text.replace(/"/g, '""')}"`;
  }

  function exportSelection(options: {
    name: string;
    format: ExportFormat;
    columns: string[];
  }) {
    setSelectionAction("export");
    try {
      const records = selectedRows.map((row) =>
        Object.fromEntries(
          options.columns.map((column) => [column, getExportValue(row, column)]),
        ),
      );
      const content =
        options.format === "csv"
          ? [
              options.columns.map(csvCell).join(","),
              ...records.map((record) =>
                options.columns.map((column) => csvCell(record[column])).join(","),
              ),
            ].join("\n")
          : records.map((record) => JSON.stringify(record)).join("\n");
      const blob = new Blob([content], {
        type: options.format === "csv" ? "text/csv;charset=utf-8" : "application/x-ndjson",
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      const safeName =
        options.name.replace(/[<>:"/\\|?*\u0000-\u001F]/g, "-").trim() ||
        `qwery-${activeLogsView}`;
      link.download = `${safeName}.${options.format}`;
      link.click();
      URL.revokeObjectURL(url);
      setSelectionMessage(
        `Exported ${selectedRows.length} selected ${activeLogsView} as ${options.format.toUpperCase()}.`,
      );
    } finally {
      setSelectionAction(null);
    }
  }

  function buildDefaultDatasetExamples() {
    return selectedActionTraces.map((trace) => ({
      input: trace.input.prompt || "No input recorded",
      goldenOutput: trace.output || "No golden output recorded",
      context: trace.input.context || undefined,
      output: trace.output || undefined,
      metadata: {
        source: "observability-logs",
        selectedView: activeLogsView,
        traceId: trace.traceId,
      },
    }));
  }

  function openDatasetMapping(dataset: EvalDataset) {
    const storageKey = `evals-dataset-mapping-${crypto.randomUUID()}`;
    sessionStorage.setItem(
      storageKey,
      JSON.stringify({
        dataset,
        selectedView: activeLogsView,
        traces: selectedActionTraces.map((trace) => ({
          ...trace,
          resolvedSessionId:
            detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
        })),
      }),
    );
    router.push(
      `/dashboard/projects/${params.id}/datasets/configure?source=${encodeURIComponent(storageKey)}`,
    );
  }

  async function loadDatasets() {
    if (datasetsLoading || datasetsLoaded) return;
    const operationId = startOperation({
      title: "Loading datasets",
      label: "Datasets",
    });
    setDatasetsLoading(true);
    try {
      setDatasets(await fetchEvalDatasets(params.id));
      setDatasetsLoaded(true);
      finishOperation(operationId);
    } catch (loadError) {
      failOperation(operationId, "Datasets could not be loaded.");
      setSelectionMessage(
        loadError instanceof Error ? loadError.message : "Failed to load datasets.",
      );
    } finally {
      setDatasetsLoading(false);
    }
  }

  async function addSelectionToDataset(datasetId: string, configureColumns: boolean) {
    if (selectedActionTraces.length === 0) return;
    const dataset = datasets.find((candidate) => candidate.id === datasetId);
    if (!dataset) return;
    if (configureColumns) {
      openDatasetMapping(dataset);
      return;
    }

    setSelectionAction("dataset");
    setSelectionMessage(null);
    try {
      const result = await addExamplesToDataset(datasetId, buildDefaultDatasetExamples());
      clearSelection();
      setSelectionMessage(
        `Added ${result.count} example${result.count === 1 ? "" : "s"} to "${dataset?.name ?? "dataset"}".`,
      );
    } catch (actionError) {
      setSelectionMessage(
        actionError instanceof Error ? actionError.message : "Failed to add examples to the dataset.",
      );
    } finally {
      setSelectionAction(null);
    }
  }

  async function createDatasetForSelection(name: string, configureColumns: boolean) {
    if (selectedActionTraces.length === 0 || !name.trim()) return;
    setSelectionAction("dataset");
    setSelectionMessage(null);
    try {
      const dataset = await createEvalDataset({
        projectId: params.id,
        name: name.trim(),
        description: `Created from ${activeSelection.size} selected ${activeLogsView}.`,
      });
      if (configureColumns) {
        setDatasets((current) => [{ ...dataset, exampleCount: 0 }, ...current]);
        openDatasetMapping(dataset);
        return;
      }

      const result = await addExamplesToDataset(dataset.id, buildDefaultDatasetExamples());
      setDatasets((current) => [{ ...dataset, exampleCount: result.count }, ...current]);
      clearSelection();
      setSelectionMessage(
        `Created dataset "${dataset.name}" with ${result.count} example${result.count === 1 ? "" : "s"}.`,
      );
    } catch (actionError) {
      setSelectionMessage(
        actionError instanceof Error ? actionError.message : "Failed to create the dataset.",
      );
    } finally {
      setSelectionAction(null);
    }
  }

  function buildSpanEvidence(traceId: string, spanId: string) {
    const span = traceDetailsByTraceId[traceId]?.spans.find(
      (candidate) => candidate.spanId === spanId,
    );
    if (!span) return null;
    const derivedToolName = span.operationName.startsWith("tool.")
      ? span.operationName.slice("tool.".length)
      : undefined;
    return {
      spanId: span.spanId,
      parentSpanId: span.parentSpanId ?? undefined,
      name: span.operationName,
      component: span.operationName.toLowerCase().includes("llm") ? "llm" : "code",
      input:
        span.attributes["input.value"] ??
        span.attributes["input"] ??
        span.attributes["llm.input"] ??
        span.attributes["tool.input"],
      output:
        span.attributes["output.value"] ??
        span.attributes["output"] ??
        span.attributes["llm.output"] ??
        span.attributes["tool.output"],
      toolName:
        span.attributes["tool.name"] ??
        span.attributes["toolName"] ??
        derivedToolName,
      toolArguments: span.attributes["tool.arguments"] ?? span.attributes["toolArguments"],
      latencyMs: span.durationMs,
      runtimeMs: span.durationMs,
      retryCount: Number(span.attributes["retry.count"] ?? span.attributes["retryCount"] ?? 0),
      error: span.status === "error" ? span.attributes["error.message"] ?? "Span failed" : undefined,
      metadata: span.attributes,
    };
  }

  function buildTraceEvidence(trace: (typeof traces)[number]) {
    return {
      traceId: trace.traceId,
      spans: (traceDetailsByTraceId[trace.traceId]?.spans ?? [])
        .map((span) => buildSpanEvidence(trace.traceId, span.spanId))
        .filter((span): span is NonNullable<typeof span> => span !== null),
      totalLatencyMs: trace.durationMs,
      finalOutput: trace.output,
      failureMode: trace.status === "error" ? "error" : "none",
      metadata: {
        model: trace.model,
        totalTokens: trace.totalTokens,
        sessionId: detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
        user_message: trace.input.prompt,
        context: trace.input.context,
      },
    };
  }

  function formatComputedMetric(metric: {
    score: number;
    value?: number | string | boolean;
    unit?: string;
    kind?: string;
  }) {
    if (metric.kind === "measurement" || metric.kind === "classification") {
      const value = metric.value ?? metric.score;
      if (metric.unit === "ms" && typeof value === "number") return `${value.toLocaleString()} ms`;
      if (metric.unit === "usd" && typeof value === "number") return `$${value.toFixed(4)}`;
      if (metric.unit === "ratio" && typeof value === "number") return `${Math.round(value * 100)}%`;
      if (metric.unit === "count") return String(value);
      return String(value);
    }
    return `${Math.round(metric.score * 100)}%`;
  }

  function metricLabel(metric: string) {
    return metric
      .split("_")
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
      .join(" ");
  }

  function metricResultValue(
    metric: {
      metric: string;
      score: number;
      passed: boolean;
      value?: number | string | boolean;
      unit?: string;
      kind?: string;
      detail?: string;
      labels?: Record<string, string>;
      details?: Record<string, unknown>;
    },
    level: LogsView,
  ) {
    return {
      display: formatComputedMetric(metric),
      score: metric.score,
      passed: metric.passed,
      detail: metric.detail,
      labels: metric.labels,
      details: metric.details,
      level: level === "sessions" ? "Session" as const : level === "traces" ? "Trace" as const : "Span" as const,
      metricLabel: metricLabel(metric.metric),
      version: metric.labels?.rubric_version
        ? `v${metric.labels.rubric_version}`
        : undefined,
    };
  }

  async function computeMetrics(
    metrics: ObservabilityMetricName[],
    integrationId?: string,
  ) {
    const sessionTargets =
      selectedSessionIds.size > 0
        ? filteredSessionRows.filter((row) => selectedSessionIds.has(row.sessionId))
        : filteredSessionRows;
    const traceTargets =
      selectedTraceIds.size > 0
        ? filteredTraceRows.filter((trace) => selectedTraceIds.has(trace.traceId))
        : filteredTraceRows;
    const spanTargets =
      selectedSpanIds.size > 0
        ? filteredSpanRows.filter((span) => selectedSpanIds.has(span.id))
        : filteredSpanRows;

    const targetCount =
      activeLogsView === "sessions"
        ? sessionTargets.length
        : activeLogsView === "traces"
          ? traceTargets.length
          : spanTargets.length;
    if (targetCount === 0) {
      setSelectionMessage(`No ${activeLogsView} are available to evaluate.`);
      return;
    }
    if (targetCount > MAX_METRIC_COMPUTE_TARGETS) {
      setSelectionMessage(
        `Select at most ${MAX_METRIC_COMPUTE_TARGETS} ${activeLogsView} before computing metrics.`,
      );
      return;
    }

    const targetIds =
      activeLogsView === "sessions"
        ? sessionTargets.map((session) => session.sessionId)
        : activeLogsView === "traces"
          ? traceTargets.map((trace) => trace.traceId)
          : spanTargets.map((span) => span.id);
    const { batchId, jobIds } = enqueueJobs({
      jobs: targetIds.map((entityId) => ({ entityId, metrics })),
      resultsHref: `/dashboard/projects/${params.id}/observability/${params.streamId}?logsView=${activeLogsView}`,
      retry: () => {
        void computeMetrics(metrics, integrationId);
      },
    });

    setMetricsComputing(true);
    setSelectionMessage(null);
    setBatchStatus(batchId, "running");
    try {
      const llmInput: LLMMetricRunInput =
        activeLogsView === "sessions"
          ? {
              projectId: params.id,
              integrationId,
              level: "session",
              metrics,
              items: sessionTargets.map((session) => {
                const sessionTraces = traces
                  .filter(
                    (trace) =>
                      (detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId) ===
                      session.sessionId,
                  )
                  .sort(
                    (left, right) =>
                      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
                  );
                return {
                  id: session.sessionId,
                  session: {
                    sessionId: session.sessionId,
                    traces: sessionTraces.map(buildTraceEvidence),
                    turnCount: session.traces,
                    completed: sessionTraces.every((trace) => trace.status !== "error"),
                    userCorrections: Math.max(0, sessionTraces.length - 1),
                    metadata: { tokens: session.tokens, durationMs: session.durationMs },
                  },
                };
              }),
            }
          : activeLogsView === "traces"
            ? {
                projectId: params.id,
                integrationId,
                level: "trace",
                metrics,
                items: traceTargets.map((trace) => ({
                  id: trace.traceId,
                  agentOutput: trace.output,
                  trace: buildTraceEvidence(trace),
                })),
              }
            : {
                projectId: params.id,
                integrationId,
                level: "span",
                metrics,
                items: spanTargets.map((span) => ({
                  id: span.id,
                  agentOutput: span.details,
                  spans: [
                    buildSpanEvidence(span.traceId, span.spanId) ?? {
                      spanId: span.spanId,
                      name: span.operation,
                      component: "code",
                      latencyMs: span.durationMs,
                      runtimeMs: span.durationMs,
                      error: span.status === "error" ? span.details || "Span failed" : undefined,
                    },
                  ],
                })),
              };

      if (integrationId) {
        const estimate = await estimateLLMMetricRun(llmInput);
        const confirmed = window.confirm(
          `Run ${estimate.calls} LLM judge call${estimate.calls === 1 ? "" : "s"} with ${estimate.model}?\n\nEstimated tokens: ${(
            estimate.estimatedPromptTokens + estimate.estimatedCompletionTokens
          ).toLocaleString()}\nEstimated cost: $${estimate.estimatedCostUsd.toFixed(4)}\n\nThe estimate is not a billing guarantee.`,
        );
        if (!confirmed) {
          setBatchStatus(batchId, "error", {
            error: "Cancelled before any provider call.",
          });
          return;
        }
        const created = await createLLMMetricRun({
          ...llmInput,
          estimateId: estimate.estimateId,
        });
        let run = created;
        let pollAttempts = 0;
        const maxPollAttempts = 200;
        while (
          run.status === "queued" ||
          run.status === "running"
        ) {
          if (pollAttempts >= maxPollAttempts) {
            throw new Error(
              "LLM evaluation timed out while waiting for the queue worker. Start it with `pnpm worker` in a separate terminal, then retry.",
            );
          }
          pollAttempts += 1;
          if (isBatchCancelled(batchId)) {
            throw new Error("Evaluation cancelled.");
          }

          await new Promise((resolve) => setTimeout(resolve, 900));
          if (isBatchCancelled(batchId)) {
            throw new Error("Evaluation cancelled.");
          }
          run = await fetchLLMMetricRun(run.id);
          for (const item of run.items) {
            const jobId = jobIds[item.id];
            if (!jobId) continue;

            if (item.status === "queued") {
              setJobStatus(jobId, "waiting");
            } else if (item.status === "running") {
              setJobStatus(jobId, "running");
            } else if (item.status === "completed") {
              setJobStatus(jobId, "done");
            } else {
              setJobStatus(jobId, "error", {
                error: item.error ?? "Evaluation failed.",
              });
            }
          }
          const progressiveValues: MetricResultValues = {};
          for (const item of run.items) {
            if (item.metrics.length === 0) continue;
            progressiveValues[item.id] = Object.fromEntries(
              item.metrics.map((metric) => [
                metric.metric,
                metricResultValue(metric, activeLogsView),
              ]),
            );
          }
          setMetricValuesByView((current) => ({
            ...current,
            [activeLogsView]: {
              ...current[activeLogsView],
              ...progressiveValues,
            },
          }));
          setMetricColumnsByView((current) => ({
            ...current,
            [activeLogsView]: metrics.map((metric) => ({
              key: metric,
              label: metric
                .split("_")
                .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
                .join(" "),
            })),
          }));
        }
        for (const item of run.items) {
          const jobId = jobIds[item.id];
          if (!jobId) continue;

          setJobStatus(
            jobId,
            item.status === "completed" ? "done" : "error",
            item.status === "failed"
              ? { error: item.error ?? "Evaluation failed." }
              : undefined,
          );
        }
        if (run.status === "failed") {
          throw new Error(run.items.find((item) => item.error)?.error ?? "LLM evaluation failed.");
        }
        return;
      }

      const result =
        activeLogsView === "sessions"
          ? await computeObservabilityMetrics({
              projectId: params.id,
              level: "session",
              metrics,
              items: sessionTargets.map((session) => {
                const sessionTraces = traces
                  .filter(
                    (trace) =>
                      (detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId) ===
                      session.sessionId,
                  )
                  .sort(
                    (left, right) =>
                      new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
                  );
                return {
                  id: session.sessionId,
                  session: {
                    sessionId: session.sessionId,
                    traces: sessionTraces.map(buildTraceEvidence),
                    turnCount: session.traces,
                    completed: sessionTraces.every((trace) => trace.status !== "error"),
                    userCorrections: Math.max(0, sessionTraces.length - 1),
                    metadata: { tokens: session.tokens, durationMs: session.durationMs },
                  },
                };
              }),
            })
          : activeLogsView === "traces"
            ? await computeObservabilityMetrics({
                projectId: params.id,
                level: "trace",
                metrics,
                items: traceTargets.map((trace) => ({
                  id: trace.traceId,
                  agentOutput: trace.output,
                  trace: buildTraceEvidence(trace),
                })),
              })
            : await computeObservabilityMetrics({
                projectId: params.id,
                level: "span",
                metrics,
                items: spanTargets.map((span) => ({
                  id: span.id,
                  spans: [
                    buildSpanEvidence(span.traceId, span.spanId) ?? {
                      spanId: span.spanId,
                      name: span.operation,
                      component: "code",
                      latencyMs: span.durationMs,
                      runtimeMs: span.durationMs,
                      error: span.status === "error" ? span.details || "Span failed" : undefined,
                    },
                  ],
                })),
              });
      const nextValues: MetricResultValues = {};
      for (const rowResult of result.results) {
        nextValues[rowResult.id] = Object.fromEntries(
          rowResult.metrics.map((metric) => [
            metric.metric,
            metricResultValue(metric, activeLogsView),
          ]),
        );
      }

      setMetricColumnsByView((current) => ({
        ...current,
        [activeLogsView]: metrics.map((metric) => ({
          key: metric,
          label: metric
            .split("_")
            .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
            .join(" "),
        })),
      }));
      setMetricValuesByView((current) => ({
        ...current,
        [activeLogsView]: nextValues,
      }));
      for (const targetId of targetIds) {
        setJobStatus(jobIds[targetId], "done");
      }
    } catch (computeError) {
      setBatchStatus(batchId, "error", {
        error:
          computeError instanceof Error
            ? computeError.message
            : "Failed to compute metrics.",
      });
    } finally {
      setMetricsComputing(false);
    }
  }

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

  const exportColumns = useMemo<ExportColumnOption[]>(() => {
    if (activeLogsView === "sessions") {
      return [
        { key: "sessionId", label: "Session" },
        { key: "traces", label: "Traces" },
        { key: "tokens", label: "Tokens" },
        { key: "duration", label: "Duration (ms)" },
        { key: "firstMessage", label: "First message" },
        { key: "lastActive", label: "Last active" },
      ];
    }

    if (activeLogsView === "traces") {
      return [
        { key: "time", label: "Time" },
        { key: "traceId", label: "Trace ID" },
        { key: "sessionId", label: "Session" },
        { key: "input", label: "Input" },
        { key: "context", label: "Context" },
        { key: "output", label: "Output" },
        { key: "model", label: "Model" },
        { key: "spans", label: "Spans" },
        { key: "duration", label: "Duration (ms)" },
        { key: "tokens", label: "Tokens" },
        { key: "tools", label: "Tools" },
        { key: "status", label: "Status" },
      ];
    }

    return [
      { key: "time", label: "Time" },
      { key: "traceId", label: "Trace ID" },
      { key: "spanId", label: "Span ID" },
      { key: "operation", label: "Operation" },
      { key: "toolCall", label: "Tool call" },
      { key: "duration", label: "Duration (ms)" },
      { key: "status", label: "Status" },
      { key: "details", label: "Details" },
    ];
  }, [activeLogsView]);

  if (loading && activeTab === "logs") {
    return (
      <div className="space-y-5">
        <ObservabilityTabs
          activeTab={activeTab}
          onTabChange={selectObservabilityTab}
        />
        <PageLoadingSkeleton
          variant="table"
          showHeader={false}
          className="min-h-[calc(100vh-100px)] px-0 py-0"
        />
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ObservabilityTabs activeTab={activeTab} onTabChange={selectObservabilityTab} />
        {activeTab === "logs" ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              className="border-accent/30 bg-white text-accent shadow-sm hover:bg-accent-soft hover:text-[#193F3E]"
              onClick={() => setMetricConfigurationOpen(true)}
            >
              <Settings2 className="mr-2 h-4 w-4" />
              Metric configuration
            </Button>
          </div>
        ) : null}
      </div>

      {error ? (
        <section className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          Unable to load traces. {error}
        </section>
      ) : null}

      <div className={tabContentPending ? "opacity-60 transition-opacity duration-150" : "transition-opacity duration-150"}>
      {deferredTab === "logs" && (
        <>
          <LogsToolbar
            activeLogsView={activeLogsView}
            viewMode={viewMode}
            timeRange={timeRange}
            searchQuery={searchQuery}
            searchColumn={searchColumn}
            sessionCount={filteredSessionRows.length}
            traceCount={filteredTraceRows.length}
            spanCount={displayedSpanCount}
            selectedCount={activeSelection.size}
            actionPending={selectionAction}
            datasets={datasets}
            datasetsLoading={datasetsLoading}
            exportColumns={exportColumns}
            metricsComputing={metricsComputing}
            expandCells={expandCells}
            columnVisibilityOptions={columnVisibilityOptions}
            onLogsViewChange={(value) => {
              clearSelection();
              setActiveLogsView(value);
            }}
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
            onClearSelection={clearSelection}
            onOpenDatasetPicker={() => void loadDatasets()}
            onAddToDataset={(datasetId, configureColumns) =>
              void addSelectionToDataset(datasetId, configureColumns)
            }
            onCreateDataset={(name, configureColumns) =>
              void createDatasetForSelection(name, configureColumns)
            }
            onExport={exportSelection}
            onComputeMetrics={(metrics, integrationId) =>
              void computeMetrics(metrics, integrationId)
            }
            onExpandCellsChange={setExpandCells}
            projectId={params.id}
            llmIntegrations={llmIntegrations}
          />

          {selectionMessage ? (
            <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-gray-700 shadow-sm">
              {selectionMessage}
            </div>
          ) : null}

          {activeLogsView === "sessions" ? (
            <SessionsTable
              rows={filteredSessionRows}
              projectId={params.id}
              streamId={effectiveStreamId}
              hiddenColumns={hiddenSessionColumns}
              selectedRowIds={selectedSessionIds}
              onSelectionChange={setSelectedSessionIds}
              metricColumns={metricColumnsByView.sessions}
              metricValues={metricValuesByView.sessions}
              expandCells={expandCells}
              onSelectSession={(row) => openSessionInspector(row.representativeTraceId, row.sessionId)}
              activeSessionId={activeInspectorSessionId}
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
              selectedRowIds={selectedTraceIds}
              onSelectionChange={setSelectedTraceIds}
              metricColumns={metricColumnsByView.traces}
              metricValues={metricValuesByView.traces}
              expandCells={expandCells}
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
              selectedRowIds={selectedSpanIds}
              onSelectionChange={setSelectedSpanIds}
              metricColumns={metricColumnsByView.spans}
              metricValues={metricValuesByView.spans}
              expandCells={expandCells}
              onSelectSpan={(row) => openSpanInspector(row.traceId, row.spanId)}
            />
          ) : null}
        </>
      )}

      {inspectorSelection && selectedInspectorTrace ? (
        <>
          {showInspectorBackdrop ? (
            <div
              className="fixed inset-0 z-40 bg-slate-900/20 transition-colors"
              aria-hidden="true"
              onClick={() => setInspectorSelection(null)}
            />
          ) : null}

          <div
            className={
              inspectorExpanded
                ? "pointer-events-none fixed inset-y-0 left-0 right-[var(--evi-dock-width,36px)] z-50"
                : "pointer-events-none fixed inset-y-0 right-[var(--evi-dock-width,36px)] z-50"
            }
          >
          <aside
            className={
              inspectorExpanded
                ? inspectorTheme === "dark"
                  ? "pointer-events-auto absolute inset-0 bg-[#0d0d0e]"
                  : "pointer-events-auto absolute inset-0 bg-gray-50"
                : inspectorTheme === "dark"
                  ? "pointer-events-auto absolute inset-y-0 right-0 border-l border-neutral-800 bg-[#0d0d0e] shadow-2xl"
                  : "pointer-events-auto absolute inset-y-0 right-0 border-l border-gray-200 bg-gray-50 shadow-2xl"
            }
            style={
              inspectorExpanded
                ? undefined
                : { width: `${inspectorWidth}px`, maxWidth: "calc(100vw - 24px)" }
            }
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
              metricValuesByView={metricValuesByView}
              onSelectionChange={updateInspectorSelection}
              onClose={() => setInspectorSelection(null)}
              onToggleTheme={() => setInspectorTheme((current) => (current === "dark" ? "light" : "dark"))}
            />
          </aside>
        </div>
        </>
      ) : null}

      {deferredTab === "trends" && (
        <TrendsView
          traces={tracesForStream}
          traceDetailsByTraceId={traceDetailsByTraceId}
          detailMetricsByTraceId={detailMetricsByTraceId}
          metricValuesByView={metricValuesByView}
        />
      )}

      {deferredTab === "agent-graph" && (
        <AgentGraphView
          traces={tracesForStream}
          traceDetailsByTraceId={traceDetailsByTraceId}
          timeRange={timeRange}
          onTimeRangeChange={setTimeRange}
          loading={loading}
          loadError={error}
          onRetry={() => setReloadTick((tick) => tick + 1)}
        />
      )}

      {deferredTab === "alerts" && (
        <AlertsView projectId={params.id} streamId={effectiveStreamId} />
      )}
      </div>

      <MetricConfigurationDrawer
        open={metricConfigurationOpen}
        projectId={params.id}
        integrations={llmIntegrations}
        onClose={() => setMetricConfigurationOpen(false)}
        onIntegrationsChange={setLlmIntegrations}
      />
      <EviContextBridge context={eviUiContext} />
    </div>
  );
}
