"use client";

import { useMemo, useState, type MouseEvent } from "react";
import { Activity, ChevronDown, CircleHelp, Cpu, Gauge, MousePointer2 } from "lucide-react";

import type { MetricResultValues } from "@/components/observability/metric-results";
import type {
  DashboardTraceDetail,
  ObservabilityTrace,
  TraceDetailMetrics,
} from "@/types/observability";
import { cn } from "@/lib/utils";

type TrendsViewProps = {
  traces: ObservabilityTrace[];
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>;
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>;
  metricValuesByView: {
    sessions: MetricResultValues;
    traces: MetricResultValues;
    spans: MetricResultValues;
  };
};

type TrendTab = "quality" | "system";
type TrendRange = "24h" | "7d" | "30d" | "all";
type Bucket = {
  key: string;
  label: string;
  timestamp: number;
  traces: ObservabilityTrace[];
};
type TrendPoint = {
  label: string;
  timestamp: number;
  value: number;
  count: number;
};
type MetricOption = {
  key: string;
  label: string;
  description: string;
  format: "percent" | "number" | "duration";
};

const QUALITY_DEFAULTS: MetricOption[] = [
  {
    key: "overall_quality",
    label: "Average metric score",
    description: "Average of all available persisted evaluation scores.",
    format: "percent",
  },
  {
    key: "agent_success",
    label: "Agent success",
    description: "Share of traces completed without an error.",
    format: "percent",
  },
  {
    key: "tool_selection_quality",
    label: "Tool selection quality",
    description: "Share of traces with successful tool selection.",
    format: "percent",
  },
  {
    key: "tool_reliability",
    label: "Tool reliability",
    description: "One minus the average tool error rate.",
    format: "percent",
  },
];

const SYSTEM_METRICS: MetricOption[] = [
  { key: "total_tokens", label: "Total tokens", description: "All recorded tokens.", format: "number" },
  { key: "input_tokens", label: "Input tokens", description: "Recorded prompt/input tokens.", format: "number" },
  { key: "output_tokens", label: "Output tokens", description: "Recorded completion/output tokens.", format: "number" },
  { key: "traces", label: "Traces", description: "Trace volume over time.", format: "number" },
  { key: "sessions", label: "Sessions", description: "Distinct sessions over time.", format: "number" },
  { key: "spans", label: "Spans", description: "Total spans over time.", format: "number" },
  { key: "tool_calls", label: "Tool calls", description: "Observed tool calls.", format: "number" },
  { key: "errors", label: "Errors", description: "Traces ending in error.", format: "number" },
  { key: "avg_latency", label: "Average latency", description: "Average trace duration.", format: "duration" },
];

const RANGE_MS: Record<Exclude<TrendRange, "all">, number> = {
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
  "30d": 30 * 24 * 60 * 60 * 1000,
};

function safeTimestamp(value: string) {
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function metricLabel(value: string) {
  return value
    .split("_")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

function formatCompact(value: number) {
  return Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(value);
}

function formatValue(value: number, format: MetricOption["format"]) {
  if (format === "percent") return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;
  if (format === "duration") {
    if (value < 1000) return `${Math.round(value)} ms`;
    return `${(value / 1000).toFixed(2)} s`;
  }
  return formatCompact(value);
}

function tokenCounts(detail: DashboardTraceDetail | undefined) {
  let input = 0;
  let output = 0;

  for (const span of detail?.spans ?? []) {
    for (const [key, rawValue] of Object.entries(span.attributes)) {
      const value = Number(rawValue);
      if (!Number.isFinite(value)) continue;
      if (/(prompt|input)[._-]?tokens?/i.test(key)) input += value;
      if (/(completion|output)[._-]?tokens?/i.test(key)) output += value;
    }
  }

  return { input, output };
}

function bucketDate(timestamp: number, range: TrendRange) {
  const date = new Date(timestamp);
  if (range === "all") {
    const weekStart = new Date(date);
    weekStart.setHours(0, 0, 0, 0);
    weekStart.setDate(date.getDate() - date.getDay());
    return weekStart;
  }
  if (range === "24h") {
    date.setMinutes(0, 0, 0);
    return date;
  }
  date.setHours(0, 0, 0, 0);
  return date;
}

function bucketLabel(timestamp: number, range: TrendRange) {
  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(range === "24h" ? { hour: "numeric" } : {}),
  });
}

function buildBuckets(traces: ObservabilityTrace[], range: TrendRange): Bucket[] {
  const grouped = new Map<number, ObservabilityTrace[]>();
  for (const trace of traces) {
    const timestamp = safeTimestamp(trace.createdAt);
    if (timestamp === 0) continue;
    const bucket = bucketDate(timestamp, range).getTime();
    const current = grouped.get(bucket) ?? [];
    current.push(trace);
    grouped.set(bucket, current);
  }

  return Array.from(grouped.entries())
    .sort(([left], [right]) => left - right)
    .map(([timestamp, rows]) => ({
      key: String(timestamp),
      label: bucketLabel(timestamp, range),
      timestamp,
      traces: rows,
    }));
}

function scoreForTrace(
  trace: ObservabilityTrace,
  metricKey: string,
  metricValues: MetricResultValues,
) {
  if (metricKey === "agent_success") return trace.agentDecision === null ? null : Number(trace.agentDecision);
  if (metricKey === "tool_selection_quality") {
    return trace.toolSelectionQuality === null ? null : Number(trace.toolSelectionQuality);
  }
  if (metricKey === "tool_reliability") {
    return trace.toolErrorRate === null ? null : Math.max(0, 1 - trace.toolErrorRate);
  }

  const persisted = metricValues[trace.traceId] ?? {};
  if (metricKey === "overall_quality") {
    const scores = Object.values(persisted)
      .map((value) => value.score)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    if (scores.length > 0) return scores.reduce((total, value) => total + value, 0) / scores.length;
    return trace.agentDecision === null ? null : Number(trace.agentDecision);
  }

  const value = persisted[metricKey]?.score;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function pointsForQuality(buckets: Bucket[], metricKey: string, metricValues: MetricResultValues) {
  return buckets.map<TrendPoint>((bucket) => {
    const values = bucket.traces
      .map((trace) => scoreForTrace(trace, metricKey, metricValues))
      .filter((value): value is number => value !== null);
    return {
      label: bucket.label,
      timestamp: bucket.timestamp,
      value: values.length > 0 ? values.reduce((total, value) => total + value, 0) / values.length : 0,
      count: values.length,
    };
  });
}

function pointsForSystem(
  buckets: Bucket[],
  metricKey: string,
  traceDetailsByTraceId: Record<string, DashboardTraceDetail>,
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>,
) {
  return buckets.map<TrendPoint>((bucket) => {
    let value = 0;
    if (metricKey === "traces") value = bucket.traces.length;
    if (metricKey === "sessions") {
      value = new Set(
        bucket.traces.map(
          (trace) => detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
        ),
      ).size;
    }
    if (metricKey === "total_tokens") {
      value = bucket.traces.reduce((total, trace) => total + trace.totalTokens, 0);
    }
    if (metricKey === "input_tokens" || metricKey === "output_tokens") {
      value = bucket.traces.reduce((total, trace) => {
        const counts = tokenCounts(traceDetailsByTraceId[trace.traceId]);
        return total + (metricKey === "input_tokens" ? counts.input : counts.output);
      }, 0);
    }
    if (metricKey === "spans") {
      value = bucket.traces.reduce(
        (total, trace) =>
          total + (detailMetricsByTraceId[trace.traceId]?.spanCount ?? trace.spanCount),
        0,
      );
    }
    if (metricKey === "tool_calls") {
      value = bucket.traces.reduce(
        (total, trace) =>
          total + (detailMetricsByTraceId[trace.traceId]?.toolCalls ?? trace.toolCalls.length),
        0,
      );
    }
    if (metricKey === "errors") {
      value = bucket.traces.filter((trace) => trace.status === "error").length;
    }
    if (metricKey === "avg_latency") {
      value =
        bucket.traces.reduce((total, trace) => total + trace.durationMs, 0) /
        Math.max(bucket.traces.length, 1);
    }
    return { label: bucket.label, timestamp: bucket.timestamp, value, count: bucket.traces.length };
  });
}

function TrendChart({
  points,
  option,
}: {
  points: TrendPoint[];
  option: MetricOption;
}) {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const width = 1000;
  const height = 250;
  const padding = { top: 24, right: 24, bottom: 48, left: 64 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(...points.map((point) => point.value), option.format === "percent" ? 1 : 0, 1);
  const xFor = (index: number) =>
    padding.left + (points.length <= 1 ? chartWidth / 2 : (index / (points.length - 1)) * chartWidth);
  const yFor = (value: number) => padding.top + chartHeight - (value / maxValue) * chartHeight;
  const path = points
    .map((point, index) => `${index === 0 ? "M" : "L"} ${xFor(index)} ${yFor(point.value)}`)
    .join(" ");

  function handleMouseMove(event: MouseEvent<SVGSVGElement>) {
    if (points.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeX = ((event.clientX - bounds.left) / bounds.width) * width;
    const ratio = Math.max(0, Math.min(1, (relativeX - padding.left) / chartWidth));
    setHoveredIndex(Math.round(ratio * Math.max(points.length - 1, 0)));
  }

  const hovered = hoveredIndex === null ? null : points[hoveredIndex];
  const tickIndexes = points.length <= 6
    ? points.map((_, index) => index)
    : [0, Math.floor((points.length - 1) / 4), Math.floor((points.length - 1) / 2), Math.floor(((points.length - 1) * 3) / 4), points.length - 1];

  return (
    <div className="relative mt-4">
      {points.length === 0 ? (
        <div className="flex h-[250px] items-center justify-center border-y border-gray-100 text-sm text-gray-500">
          No data is available for this range.
        </div>
      ) : (
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-auto min-h-[280px] w-full touch-none"
          role="img"
          aria-label={`${option.label} trend chart`}
          onMouseMove={handleMouseMove}
          onMouseLeave={() => setHoveredIndex(null)}
        >
          {[0, 0.25, 0.5, 0.75, 1].map((ratio) => {
            const value = maxValue * ratio;
            const y = yFor(value);
            return (
              <g key={ratio}>
                <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#e5e7eb" />
                <text x={padding.left - 12} y={y + 4} textAnchor="end" fontSize="12" fill="#6b7280">
                  {formatValue(value, option.format)}
                </text>
              </g>
            );
          })}

          <path d={path} fill="none" stroke="#7c3aed" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
          {points.map((point, index) => (
            <circle
              key={`${point.timestamp}-${index}`}
              cx={xFor(index)}
              cy={yFor(point.value)}
              r={hoveredIndex === index ? 6 : 3.5}
              fill="#7c3aed"
              stroke="white"
              strokeWidth="2"
            />
          ))}

          {tickIndexes.map((index) => (
            <text
              key={`tick-${index}`}
              x={xFor(index)}
              y={height - 16}
              textAnchor="middle"
              fontSize="12"
              fill="#6b7280"
            >
              {points[index]?.label}
            </text>
          ))}

          {hovered ? (
            <line
              x1={xFor(hoveredIndex ?? 0)}
              x2={xFor(hoveredIndex ?? 0)}
              y1={padding.top}
              y2={padding.top + chartHeight}
              stroke="#a78bfa"
              strokeDasharray="4 4"
            />
          ) : null}
        </svg>
      )}

      {hovered ? (
        <div
          className="pointer-events-none absolute top-2 z-10 min-w-40 rounded-lg border border-gray-200 bg-white px-3 py-2 shadow-lg"
          style={{
            left: `${Math.max(4, Math.min(82, ((hoveredIndex ?? 0) / Math.max(points.length - 1, 1)) * 100))}%`,
          }}
        >
          <p className="text-xs font-medium text-gray-500">{hovered.label}</p>
          <p className="mt-1 text-sm font-semibold text-gray-950">
            {formatValue(hovered.value, option.format)}
          </p>
          <p className="mt-0.5 text-xs text-gray-500">
            {hovered.count} trace{hovered.count === 1 ? "" : "s"}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function TrendsView({
  traces,
  traceDetailsByTraceId,
  detailMetricsByTraceId,
  metricValuesByView,
}: TrendsViewProps) {
  const [activeTab, setActiveTab] = useState<TrendTab>("quality");
  const [range, setRange] = useState<TrendRange>("30d");

  const visibleTraces = useMemo(() => {
    const cutoff = range === "all" ? null : Date.now() - RANGE_MS[range];
    return traces
      .filter((trace) => cutoff === null || safeTimestamp(trace.createdAt) >= cutoff)
      .sort((left, right) => safeTimestamp(left.createdAt) - safeTimestamp(right.createdAt));
  }, [range, traces]);

  const qualityOptions = useMemo(() => {
    const persisted = new Set<string>();
    for (const metrics of Object.values(metricValuesByView.traces)) {
      for (const [metric, value] of Object.entries(metrics)) {
        if (typeof value.score === "number") persisted.add(metric);
      }
    }
    return [
      ...QUALITY_DEFAULTS,
      ...Array.from(persisted)
        .sort()
        .map<MetricOption>((metric) => ({
          key: metric,
          label: metricLabel(metric),
          description: "Persisted trace evaluation score.",
          format: "percent",
        })),
    ];
  }, [metricValuesByView.traces]);

  const buckets = useMemo(() => buildBuckets(visibleTraces, range), [range, visibleTraces]);
  const options = activeTab === "quality" ? qualityOptions : SYSTEM_METRICS;
  const chartSeries = useMemo(
    () =>
      options.map((option) => ({
        option,
        points:
          activeTab === "quality"
            ? pointsForQuality(buckets, option.key, metricValuesByView.traces)
            : pointsForSystem(
                buckets,
                option.key,
                traceDetailsByTraceId,
                detailMetricsByTraceId,
              ),
      })),
    [
      activeTab,
      buckets,
      detailMetricsByTraceId,
      metricValuesByView.traces,
      options,
      traceDetailsByTraceId,
    ],
  );

  const totalSessions = new Set(
    visibleTraces.map(
      (trace) => detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
    ),
  ).size;
  const totalSpans = visibleTraces.reduce(
    (total, trace) => total + (detailMetricsByTraceId[trace.traceId]?.spanCount ?? trace.spanCount),
    0,
  );
  const totalTokens = visibleTraces.reduce((total, trace) => total + trace.totalTokens, 0);
  const tokenBreakdown = visibleTraces.reduce(
    (total, trace) => {
      const current = tokenCounts(traceDetailsByTraceId[trace.traceId]);
      total.input += current.input;
      total.output += current.output;
      return total;
    },
    { input: 0, output: 0 },
  );
  const qualityValues = visibleTraces
    .map((trace) => scoreForTrace(trace, "overall_quality", metricValuesByView.traces))
    .filter((value): value is number => value !== null);
  const averageQuality =
    qualityValues.length > 0
      ? qualityValues.reduce((total, value) => total + value, 0) / qualityValues.length
      : 0;

  const summary =
    activeTab === "quality"
      ? [
          { label: "Average quality", value: formatValue(averageQuality, "percent") },
          { label: "Metrics available", value: String(Math.max(qualityOptions.length - QUALITY_DEFAULTS.length, 0)) },
          { label: "Evaluated traces", value: formatCompact(qualityValues.length) },
        ]
      : [
          { label: "Total tokens", value: formatCompact(totalTokens) },
          { label: "Input tokens", value: tokenBreakdown.input > 0 ? formatCompact(tokenBreakdown.input) : "Not recorded" },
          { label: "Output tokens", value: tokenBreakdown.output > 0 ? formatCompact(tokenBreakdown.output) : "Not recorded" },
          { label: "Sessions", value: formatCompact(totalSessions) },
          { label: "Traces", value: formatCompact(visibleTraces.length) },
          { label: "Spans", value: formatCompact(totalSpans) },
        ];

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => setActiveTab("quality")}
            className={cn(
              "border-b-2 px-4 py-2 text-sm font-semibold transition-colors",
              activeTab === "quality"
                ? "border-violet-600 text-gray-950"
                : "border-transparent text-gray-500 hover:text-gray-900",
            )}
          >
            Agent Quality
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("system")}
            className={cn(
              "border-b-2 px-4 py-2 text-sm font-semibold transition-colors",
              activeTab === "system"
                ? "border-violet-600 text-gray-950"
                : "border-transparent text-gray-500 hover:text-gray-900",
            )}
          >
            System Metrics
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="relative min-w-44">
            <span className="sr-only">Trend time range</span>
            <select
              value={range}
              onChange={(event) => setRange(event.target.value as TrendRange)}
              className="h-10 w-full appearance-none rounded-lg border border-gray-200 bg-white px-3 pr-8 text-sm font-medium text-gray-800"
            >
              <option value="24h">Last 24 hours</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="all">All time</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-gray-400" />
          </label>
        </div>
      </div>

      <div className="px-5 py-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              {activeTab === "quality" ? (
                <Gauge className="h-5 w-5 text-violet-600" />
              ) : (
                <Cpu className="h-5 w-5 text-violet-600" />
              )}
              <h2 className="text-lg font-semibold text-gray-950">
                {activeTab === "quality" ? "Agent Quality" : "System Metrics"}
              </h2>
            </div>
            <p className="mt-1 text-sm text-gray-500">
              {activeTab === "quality"
                ? "Average evaluation scores and agent reliability shown together."
                : "Traffic, token, latency, and execution totals shown together."}
            </p>
          </div>
          <div className="hidden items-center gap-2 text-xs text-gray-500 sm:flex">
            <MousePointer2 className="h-4 w-4" />
            Hover over the graph to inspect values
          </div>
        </div>

        <div className={cn("mt-5 grid border-y border-gray-100", activeTab === "quality" ? "sm:grid-cols-3" : "sm:grid-cols-3 lg:grid-cols-6")}>
          {summary.map((item) => (
            <div key={item.label} className="border-b border-gray-100 px-4 py-3 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0">
              <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{item.label}</p>
              <p className="mt-1 text-lg font-semibold text-gray-950">{item.value}</p>
            </div>
          ))}
        </div>

        <div className="mt-6 grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
          {chartSeries.map(({ option, points }) => {
            const average =
              points.length > 0
                ? points.reduce((total, point) => total + point.value, 0) / points.length
                : 0;
            return (
              <section
                key={option.key}
                className="min-w-0 rounded-lg border border-gray-200 bg-white p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="text-sm font-semibold text-gray-950">{option.label}</h3>
                      <CircleHelp className="h-3.5 w-3.5 text-gray-400" aria-hidden="true" />
                    </div>
                    <p className="mt-1 text-xs leading-5 text-gray-500">{option.description}</p>
                  </div>
                  <p className="shrink-0 text-lg font-semibold text-violet-700">
                    {formatValue(average, option.format)}
                  </p>
                </div>
                <TrendChart points={points} option={option} />
              </section>
            );
          })}
        </div>

        <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
          <Activity className="h-4 w-4 text-violet-500" />
          Values are grouped {range === "all" ? "weekly" : range === "24h" ? "hourly" : "daily"} from the loaded trace data.
        </div>
      </div>
    </section>
  );
}
