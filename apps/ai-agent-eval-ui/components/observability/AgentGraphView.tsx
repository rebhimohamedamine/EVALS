"use client";

import { useMemo, useState } from "react";

import { AgentMapHeader } from "@/components/observability/agent-map/AgentMapHeader";
import { buildInsightRows, buildSummaryCells } from "@/components/observability/agent-map/build-insights";
import { buildAgentRoute } from "@/components/observability/agent-map/build-route";
import { InsightRows } from "@/components/observability/agent-map/InsightRows";
import { MainPathTrendChart } from "@/components/observability/agent-map/MainPathTrendChart";
import { RouteView } from "@/components/observability/agent-map/RouteView";
import { AgentMapEmptyState, AgentMapErrorState, AgentMapLoadingSkeleton } from "@/components/observability/agent-map/states";
import { SummaryStrip } from "@/components/observability/agent-map/SummaryStrip";
import { getAgentMapCssVars, type AgentMapTheme } from "@/components/observability/agent-map/theme";
import { buildAgentMap } from "@/lib/agent-graph/mapper";
import type { DashboardTraceDetail, ObservabilityTrace } from "@/types/observability";

type TimeRange = "1h" | "24h" | "7d" | "30d" | "all";

const RANGE_MS: Record<Exclude<TimeRange, "all">, number> = {
  "1h": 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function safeDateMs(value: string) {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function filterByRange(traces: ObservabilityTrace[], range: TimeRange) {
  if (range === "all") return traces;
  const rangeMs = RANGE_MS[range];
  const now = Date.now();
  return traces.filter((trace) => now - safeDateMs(trace.createdAt) <= rangeMs);
}

type AgentGraphViewProps = {
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  timeRange?: TimeRange;
  onTimeRangeChange?: (value: TimeRange) => void;
  loading?: boolean;
  loadError?: string | null;
  onRetry?: () => void;
};

export function AgentGraphView({
  traces,
  traceDetailsByTraceId,
  timeRange: timeRangeProp,
  onTimeRangeChange,
  loading = false,
  loadError = null,
  onRetry,
}: AgentGraphViewProps) {
  const [internalTimeRange, setInternalTimeRange] = useState<TimeRange>("all");
  const [compareEnabled, setCompareEnabled] = useState(false);
  const [theme, setTheme] = useState<AgentMapTheme>("light");
  const [selectedStopId, setSelectedStopId] = useState<string | null>(null);

  const timeRange = timeRangeProp ?? internalTimeRange;
  const setTimeRange = onTimeRangeChange ?? setInternalTimeRange;

  const filteredTraces = useMemo(() => filterByRange(traces, timeRange), [traces, timeRange]);

  const model = useMemo(
    () => buildAgentMap(filteredTraces, traceDetailsByTraceId),
    [filteredTraces, traceDetailsByTraceId],
  );
  const route = useMemo(() => buildAgentRoute(model), [model]);
  const summaryCells = useMemo(() => buildSummaryCells(model, route), [model, route]);
  const insightRows = useMemo(() => buildInsightRows(model, route), [model, route]);

  function handleSelectNode(nodeId: string) {
    setSelectedStopId(nodeId);
    document.querySelector('[data-test="agent-map-route-card"]')?.scrollIntoView({ block: "nearest" });
  }

  function handleViewRunsForPath(pathId: string) {
    const firstStopId = pathId.split(">")[1];
    if (firstStopId) handleSelectNode(firstStopId);
  }

  function resetFilters() {
    setTimeRange("all");
  }

  const body = loading ? (
    <AgentMapLoadingSkeleton />
  ) : loadError ? (
    <AgentMapErrorState message={loadError} onRetry={onRetry} />
  ) : filteredTraces.length === 0 ? (
    <AgentMapEmptyState onReset={resetFilters} />
  ) : (
    <>
      <SummaryStrip cells={summaryCells} compareEnabled={compareEnabled} />

      <RouteView
        route={route}
        onViewRuns={handleViewRunsForPath}
        selectedStopId={selectedStopId}
        onSelectStop={setSelectedStopId}
      />

      <div className="grid gap-4 lg:grid-cols-2">
        <InsightRows rows={insightRows} onSelectNode={handleSelectNode} />
        <MainPathTrendChart />
      </div>
    </>
  );

  return (
    <section
      className="mx-auto w-full max-w-[1120px] space-y-4 rounded-xl p-1"
      style={getAgentMapCssVars(theme)}
      data-test="agent-map-view"
    >
      <AgentMapHeader
        compareEnabled={compareEnabled}
        onToggleCompare={() => setCompareEnabled((value) => !value)}
        timeRange={timeRange}
        onTimeRangeChange={setTimeRange}
        theme={theme}
        onToggleTheme={() => setTheme((value) => (value === "dark" ? "light" : "dark"))}
      />
      {body}
    </section>
  );
}
