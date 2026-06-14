"use client";

import {
  CalendarDays,
  ChevronDown,
  Filter,
  GripVertical,
  Info,
  Search,
  SlidersHorizontal,
  X,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
  type MouseEvent,
} from "react";

import type { MetricResultValues } from "@/components/observability/metric-results";
import { cn } from "@/lib/utils";
import type {
  DashboardTraceDetail,
  ObservabilityTrace,
  TraceDetailMetrics,
} from "@/types/observability";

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
type GroupBy = "auto" | "hour" | "day" | "week";
type StatusFilter = "all" | "ok" | "error";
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
  { key: "input_tokens", label: "Input tokens", description: "Recorded prompt and input tokens.", format: "number" },
  { key: "output_tokens", label: "Output tokens", description: "Recorded completion and output tokens.", format: "number" },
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

const RANGE_LABELS: Record<TrendRange, string> = {
  "24h": "Last 24 hours",
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  all: "All time",
};

const GROUP_LABELS: Record<GroupBy, string> = {
  auto: "Group by: Auto",
  hour: "Group by: Hour",
  day: "Group by: Day",
  week: "Group by: Week",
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
  return Intl.NumberFormat("en-US", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(value);
}

function formatValue(value: number, format: MetricOption["format"]) {
  if (format === "percent") {
    return `${(value * 100).toFixed(value >= 0.1 ? 1 : 2)}%`;
  }
  if (format === "duration") {
    return value < 1000
      ? `${Math.round(value)} ms`
      : `${(value / 1000).toFixed(2)} s`;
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

function resolvedGroup(range: TrendRange, groupBy: GroupBy) {
  if (groupBy !== "auto") return groupBy;
  if (range === "24h") return "hour";
  if (range === "all") return "week";
  return "day";
}

function bucketDate(timestamp: number, groupBy: Exclude<GroupBy, "auto">) {
  const date = new Date(timestamp);
  if (groupBy === "week") {
    date.setHours(0, 0, 0, 0);
    date.setDate(date.getDate() - date.getDay());
    return date;
  }
  if (groupBy === "hour") {
    date.setMinutes(0, 0, 0);
    return date;
  }
  date.setHours(0, 0, 0, 0);
  return date;
}

function bucketLabel(timestamp: number, groupBy: Exclude<GroupBy, "auto">) {
  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    ...(groupBy === "hour" ? { hour: "numeric" } : {}),
  });
}

function buildBuckets(
  traces: ObservabilityTrace[],
  range: TrendRange,
  groupBy: GroupBy,
): Bucket[] {
  const grouping = resolvedGroup(range, groupBy);
  const grouped = new Map<number, ObservabilityTrace[]>();

  for (const trace of traces) {
    const timestamp = safeTimestamp(trace.createdAt);
    if (timestamp === 0) continue;
    const bucket = bucketDate(timestamp, grouping).getTime();
    grouped.set(bucket, [...(grouped.get(bucket) ?? []), trace]);
  }

  return Array.from(grouped.entries())
    .sort(([left], [right]) => left - right)
    .map(([timestamp, rows]) => ({
      key: String(timestamp),
      label: bucketLabel(timestamp, grouping),
      timestamp,
      traces: rows,
    }));
}

function scoreForTrace(
  trace: ObservabilityTrace,
  metricKey: string,
  metricValues: MetricResultValues,
) {
  if (metricKey === "agent_success") {
    return trace.agentDecision === null ? null : Number(trace.agentDecision);
  }
  if (metricKey === "tool_selection_quality") {
    return trace.toolSelectionQuality === null
      ? null
      : Number(trace.toolSelectionQuality);
  }
  if (metricKey === "tool_reliability") {
    return trace.toolErrorRate === null
      ? null
      : Math.max(0, 1 - trace.toolErrorRate);
  }

  const persisted = metricValues[trace.traceId] ?? {};
  if (metricKey === "overall_quality") {
    const scores = Object.values(persisted)
      .map((value) => value.score)
      .filter(
        (value): value is number =>
          typeof value === "number" && Number.isFinite(value),
      );
    if (scores.length > 0) {
      return scores.reduce((total, value) => total + value, 0) / scores.length;
    }
    return trace.agentDecision === null ? null : Number(trace.agentDecision);
  }

  const value = persisted[metricKey]?.score;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function pointsForQuality(
  buckets: Bucket[],
  metricKey: string,
  metricValues: MetricResultValues,
) {
  return buckets.map<TrendPoint>((bucket) => {
    const values = bucket.traces
      .map((trace) => scoreForTrace(trace, metricKey, metricValues))
      .filter((value): value is number => value !== null);
    return {
      label: bucket.label,
      timestamp: bucket.timestamp,
      value:
        values.length > 0
          ? values.reduce((total, value) => total + value, 0) / values.length
          : 0,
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
          (trace) =>
            detailMetricsByTraceId[trace.traceId]?.sessionId ?? trace.sessionId,
        ),
      ).size;
    }
    if (metricKey === "total_tokens") {
      value = bucket.traces.reduce(
        (total, trace) => total + trace.totalTokens,
        0,
      );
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
          total +
          (detailMetricsByTraceId[trace.traceId]?.spanCount ?? trace.spanCount),
        0,
      );
    }
    if (metricKey === "tool_calls") {
      value = bucket.traces.reduce(
        (total, trace) =>
          total +
          (detailMetricsByTraceId[trace.traceId]?.toolCalls ??
            trace.toolCalls.length),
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
    return {
      label: bucket.label,
      timestamp: bucket.timestamp,
      value,
      count: bucket.traces.length,
    };
  });
}

function aggregateLabel(points: TrendPoint[], option: MetricOption) {
  const available = points.filter((point) => point.count > 0);
  if (available.length === 0) return "No data";
  const value =
    option.format === "percent" || option.key === "avg_latency"
      ? available.reduce((total, point) => total + point.value, 0) /
        available.length
      : available.reduce((total, point) => total + point.value, 0);
  return `${formatValue(value, option.format)} ${
    option.format === "percent" || option.key === "avg_latency" ? "avg" : "total"
  }`;
}

function TrendChart({
  points,
  option,
}: {
  points: TrendPoint[];
  option: MetricOption;
}) {
  const available = points.filter((point) => point.count > 0);
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const width = 640;
  const height = 160;
  const padding = { top: 10, right: 10, bottom: 28, left: 48 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const maxValue = Math.max(
    ...available.map((point) => point.value),
    option.format === "percent" ? 1 : 0,
    1,
  );
  const sparse = available.length < 5;
  const xFor = (index: number) =>
    padding.left +
    (available.length <= 1
      ? chartWidth / 2
      : (index / (available.length - 1)) * chartWidth);
  const yFor = (value: number) =>
    padding.top + chartHeight - (value / maxValue) * chartHeight;
  const path = available
    .map(
      (point, index) =>
        `${index === 0 ? "M" : "L"} ${xFor(index)} ${yFor(point.value)}`,
    )
    .join(" ");

  function handleMouseMove(event: MouseEvent<SVGSVGElement>) {
    if (available.length === 0) return;
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeX = ((event.clientX - bounds.left) / bounds.width) * width;
    const ratio = Math.max(
      0,
      Math.min(1, (relativeX - padding.left) / chartWidth),
    );
    setHoveredIndex(
      Math.round(ratio * Math.max(available.length - 1, 0)),
    );
  }

  const hovered =
    hoveredIndex === null ? null : available[hoveredIndex] ?? null;
  const tickIndexes =
    available.length <= 4
      ? available.map((_, index) => index)
      : [0, Math.floor((available.length - 1) / 2), available.length - 1];
  const barWidth = Math.min(54, chartWidth / Math.max(available.length * 1.8, 1));

  if (available.length === 0) {
    return (
      <div className="flex h-40 items-center justify-center text-[13px] text-gray-500">
        No data for this period
      </div>
    );
  }

  return (
    <div className="relative mt-3 h-40">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-40 w-full touch-none"
        role="img"
        aria-label={`${option.label} trend chart`}
        onMouseMove={handleMouseMove}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {[0, 0.5, 1].map((ratio) => {
          const value = maxValue * ratio;
          const y = yFor(value);
          return (
            <g key={ratio}>
              <line
                x1={padding.left}
                x2={width - padding.right}
                y1={y}
                y2={y}
                stroke="#e5e7eb"
                strokeWidth="0.5"
              />
              <text
                x={padding.left - 8}
                y={y + 4}
                textAnchor="end"
                fontSize="11"
                fill="#6b7280"
              >
                {formatValue(value, option.format)}
              </text>
            </g>
          );
        })}

        {sparse
          ? available.map((point, index) => (
              <rect
                key={point.timestamp}
                x={xFor(index) - barWidth / 2}
                y={yFor(point.value)}
                width={barWidth}
                height={Math.max(1, padding.top + chartHeight - yFor(point.value))}
                rx="3"
                fill="#378ADD"
              />
            ))
          : (
              <>
                <path
                  d={path}
                  fill="none"
                  stroke="#378ADD"
                  strokeWidth="2"
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
                {available.map((point, index) => (
                  <circle
                    key={point.timestamp}
                    cx={xFor(index)}
                    cy={yFor(point.value)}
                    r={hoveredIndex === index ? 4 : 2.5}
                    fill="#378ADD"
                    stroke="white"
                    strokeWidth="1.5"
                  />
                ))}
              </>
            )}

        <line
          x1={xFor(available.length - 1)}
          x2={xFor(available.length - 1)}
          y1={padding.top}
          y2={padding.top + chartHeight}
          stroke="#534AB7"
          strokeWidth="0.5"
        />

        {tickIndexes.map((index) => (
          <text
            key={`tick-${index}`}
            x={xFor(index)}
            y={height - 8}
            textAnchor="middle"
            fontSize="11"
            fill="#6b7280"
          >
            {available[index]?.label}
          </text>
        ))}
      </svg>

      {hovered ? (
        <div
          className="pointer-events-none absolute top-1 z-10 min-w-32 rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs"
          style={{
            left: `${Math.max(
              4,
              Math.min(
                72,
                ((hoveredIndex ?? 0) /
                  Math.max(available.length - 1, 1)) *
                  100,
              ),
            )}%`,
          }}
        >
          <p className="text-gray-500">{hovered.label}</p>
          <p className="mt-0.5 font-medium text-gray-900">
            {formatValue(hovered.value, option.format)}
          </p>
          <p className="mt-0.5 text-gray-500">
            {hovered.count} trace{hovered.count === 1 ? "" : "s"}
          </p>
        </div>
      ) : null}
    </div>
  );
}

function PillSelect({
  icon,
  label,
  value,
  onChange,
  options,
}: {
  icon?: React.ReactNode;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<{ value: string; label: string }>;
}) {
  return (
    <label className="relative inline-flex h-9 items-center gap-2 rounded-full border border-gray-200 bg-white px-3 text-[13px] text-gray-700">
      {icon}
      <span>{label}</span>
      <select
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="absolute inset-0 cursor-pointer appearance-none opacity-0"
        aria-label={label}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown className="h-3.5 w-3.5 text-gray-400" />
    </label>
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
  const [groupBy, setGroupBy] = useState<GroupBy>("auto");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [hiddenMetricKeys, setHiddenMetricKeys] = useState<Set<string>>(
    new Set(),
  );
  const [metricOrder, setMetricOrder] = useState<string[]>([
    ...QUALITY_DEFAULTS.map((option) => option.key),
    ...SYSTEM_METRICS.map((option) => option.key),
  ]);
  const draggedMetric = useRef<string | null>(null);

  const qualityOptions = useMemo(() => {
    const persisted = new Set<string>();
    for (const metrics of Object.values(metricValuesByView.traces)) {
      for (const [metric, value] of Object.entries(metrics)) {
        if (typeof value.score === "number") persisted.add(metric);
      }
    }
    const defaultKeys = new Set(QUALITY_DEFAULTS.map((option) => option.key));
    return [
      ...QUALITY_DEFAULTS,
      ...Array.from(persisted)
        .filter((metric) => !defaultKeys.has(metric))
        .sort()
        .map<MetricOption>((metric) => ({
          key: metric,
          label: metricLabel(metric),
          description: "Persisted trace evaluation score.",
          format: "percent",
        })),
    ];
  }, [metricValuesByView.traces]);

  useEffect(() => {
    const keys = [
      ...qualityOptions.map((option) => option.key),
      ...SYSTEM_METRICS.map((option) => option.key),
    ];
    setMetricOrder((current) => [
      ...current.filter((key) => keys.includes(key)),
      ...keys.filter((key) => !current.includes(key)),
    ]);
  }, [qualityOptions]);

  useEffect(() => {
    if (!visibilityOpen) return;
    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setVisibilityOpen(false);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [visibilityOpen]);

  const visibleTraces = useMemo(() => {
    const cutoff = range === "all" ? null : Date.now() - RANGE_MS[range];
    const query = searchQuery.trim().toLowerCase();
    return traces
      .filter(
        (trace) =>
          (cutoff === null || safeTimestamp(trace.createdAt) >= cutoff) &&
          (statusFilter === "all" || trace.status === statusFilter) &&
          (query.length === 0 ||
            trace.traceId.toLowerCase().includes(query) ||
            trace.sessionId.toLowerCase().includes(query) ||
            trace.input.prompt.toLowerCase().includes(query) ||
            trace.output.toLowerCase().includes(query) ||
            trace.model.toLowerCase().includes(query)),
      )
      .sort(
        (left, right) =>
          safeTimestamp(left.createdAt) - safeTimestamp(right.createdAt),
      );
  }, [range, searchQuery, statusFilter, traces]);

  const buckets = useMemo(
    () => buildBuckets(visibleTraces, range, groupBy),
    [groupBy, range, visibleTraces],
  );
  const activeOptions =
    activeTab === "quality" ? qualityOptions : SYSTEM_METRICS;
  const chartSeries = useMemo(() => {
    const byKey = new Map(
      activeOptions.map((option) => [
        option.key,
        {
          option,
          points:
            activeTab === "quality"
              ? pointsForQuality(
                  buckets,
                  option.key,
                  metricValuesByView.traces,
                )
              : pointsForSystem(
                  buckets,
                  option.key,
                  traceDetailsByTraceId,
                  detailMetricsByTraceId,
                ),
        },
      ]),
    );
    return metricOrder
      .map((key) => byKey.get(key))
      .filter(
        (
          series,
        ): series is { option: MetricOption; points: TrendPoint[] } =>
          Boolean(series) && !hiddenMetricKeys.has(series!.option.key),
      );
  }, [
    activeOptions,
    activeTab,
    buckets,
    detailMetricsByTraceId,
    hiddenMetricKeys,
    metricOrder,
    metricValuesByView.traces,
    traceDetailsByTraceId,
  ]);

  const qualityValues = visibleTraces
    .map((trace) =>
      scoreForTrace(trace, "overall_quality", metricValuesByView.traces),
    )
    .filter((value): value is number => value !== null);
  const averageQuality =
    qualityValues.length > 0
      ? qualityValues.reduce((total, value) => total + value, 0) /
        qualityValues.length
      : null;
  const metricsAvailable = Math.max(
    qualityOptions.length - QUALITY_DEFAULTS.length,
    0,
  );
  const summary = [
    {
      label: "Average quality",
      value:
        averageQuality === null
          ? "—"
          : formatValue(averageQuality, "percent"),
    },
    {
      label: "Metrics available",
      value: metricsAvailable === 0 ? "—" : String(metricsAvailable),
    },
    {
      label: "Evaluated traces",
      value: qualityValues.length === 0 ? "—" : formatCompact(qualityValues.length),
    },
  ];

  function toggleMetric(key: string) {
    setHiddenMetricKeys((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function reorderMetric(targetKey: string) {
    const sourceKey = draggedMetric.current;
    if (!sourceKey || sourceKey === targetKey) return;
    setMetricOrder((current) => {
      const next = current.filter((key) => key !== sourceKey);
      next.splice(next.indexOf(targetKey), 0, sourceKey);
      return next;
    });
  }

  function metricCheckbox(option: MetricOption) {
    return (
      <div
        key={option.key}
        draggable
        onDragStart={() => {
          draggedMetric.current = option.key;
        }}
        onDragOver={(event: DragEvent<HTMLDivElement>) => event.preventDefault()}
        onDrop={() => reorderMetric(option.key)}
        onDragEnd={() => {
          draggedMetric.current = null;
        }}
        className="flex h-9 items-center gap-2 px-3 text-[13px] text-gray-700"
      >
        <GripVertical className="h-3.5 w-3.5 cursor-grab text-gray-400" />
        <input
          type="checkbox"
          checked={!hiddenMetricKeys.has(option.key)}
          onChange={() => toggleMetric(option.key)}
          className="h-3.5 w-3.5 rounded border-gray-300 accent-[#534AB7]"
        />
        <span className="truncate">{option.label}</span>
      </div>
    );
  }

  return (
    <section className="relative space-y-4">
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-gray-200/80 bg-white p-2">
        <PillSelect
          icon={<CalendarDays className="h-4 w-4 text-gray-500" />}
          label={RANGE_LABELS[range]}
          value={range}
          onChange={(value) => setRange(value as TrendRange)}
          options={Object.entries(RANGE_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        <PillSelect
          icon={<Filter className="h-4 w-4 text-gray-500" />}
          label={
            statusFilter === "all"
              ? "Filters"
              : `Status: ${statusFilter === "ok" ? "Ok" : "Error"}`
          }
          value={statusFilter}
          onChange={(value) => setStatusFilter(value as StatusFilter)}
          options={[
            { value: "all", label: "All statuses" },
            { value: "ok", label: "Ok" },
            { value: "error", label: "Error" },
          ]}
        />
        <label className="flex h-9 min-w-48 flex-1 items-center gap-2 rounded-full border border-gray-200 bg-white px-3 text-[13px] text-gray-700 lg:max-w-72">
          <Search className="h-4 w-4 text-gray-400" />
          <input
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Search traces"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-gray-400"
          />
        </label>
        <PillSelect
          label={GROUP_LABELS[groupBy]}
          value={groupBy}
          onChange={(value) => setGroupBy(value as GroupBy)}
          options={Object.entries(GROUP_LABELS).map(([value, label]) => ({
            value,
            label,
          }))}
        />
        <button
          type="button"
          onClick={() => setVisibilityOpen(true)}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-gray-200 bg-white text-gray-500 hover:bg-gray-50 hover:text-gray-900"
          aria-label="Choose charts to display"
          title="Choose charts to display"
        >
          <SlidersHorizontal className="h-4 w-4" />
        </button>
      </div>

      <div className="flex border-b border-gray-200">
        {[
          {
            key: "quality" as const,
            label: "Agent Quality",
            description:
              "Average evaluation scores and agent reliability shown together.",
          },
          {
            key: "system" as const,
            label: "System Metrics",
            description:
              "Traffic, token, latency, and execution totals shown together.",
          },
        ].map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setActiveTab(tab.key)}
            className={cn(
              "inline-flex h-10 items-center gap-1.5 border-b-2 px-3 text-[13px] font-medium",
              activeTab === tab.key
                ? "border-[#534AB7] text-gray-900"
                : "border-transparent text-gray-500 hover:text-gray-800",
            )}
          >
            {tab.label}
            <span title={tab.description}>
              <Info
                className="h-3.5 w-3.5 text-gray-400"
                aria-label={tab.description}
              />
            </span>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {summary.map((item) => (
          <div
            key={item.label}
            className="rounded-md bg-gray-100/80 px-4 py-3"
          >
            <p className="text-xs text-gray-500">{item.label}</p>
            <p className="mt-1 text-[22px] font-medium leading-7 text-gray-900">
              {item.value}
            </p>
          </div>
        ))}
      </div>

      {chartSeries.length > 0 ? (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
          {chartSeries.map(({ option, points }) => (
            <article
              key={option.key}
              className="min-w-0 rounded-lg border border-gray-200/80 bg-white p-4"
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="truncate text-sm font-medium text-gray-900">
                  {option.label}
                </h3>
                <span className="shrink-0 text-sm text-gray-500">
                  {aggregateLabel(points, option)}
                </span>
              </div>
              <p className="mt-1 truncate text-xs text-gray-500">
                {option.description}
              </p>
              <TrendChart points={points} option={option} />
              <div className="mt-2 flex items-center gap-2 text-xs text-gray-500">
                <span className="h-2 w-2 rounded-[2px] bg-[#378ADD]" />
                {option.label}
              </div>
            </article>
          ))}
        </div>
      ) : (
        <div className="flex h-40 items-center justify-center rounded-lg border border-gray-200/80 bg-white text-[13px] text-gray-500">
          No charts selected
        </div>
      )}

      {visibilityOpen ? (
        <>
          <button
            type="button"
            className="fixed inset-0 z-40 cursor-default bg-black/5"
            onClick={() => setVisibilityOpen(false)}
            aria-label="Close chart visibility panel"
          />
          <aside className="fixed bottom-0 left-0 top-0 z-50 w-60 overflow-y-auto border-r border-gray-200 bg-white">
            <div className="flex h-12 items-center justify-between border-b border-gray-200 px-3">
              <h2 className="text-[13px] font-medium text-gray-900">
                Charts to display
              </h2>
              <button
                type="button"
                onClick={() => setVisibilityOpen(false)}
                className="flex h-7 w-7 items-center justify-center text-gray-400 hover:text-gray-900"
                aria-label="Close chart visibility panel"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="py-2">
              <p className="px-3 py-2 text-[11px] font-medium text-gray-400">
                Agent Quality
              </p>
              {metricOrder
                .map((key) => qualityOptions.find((option) => option.key === key))
                .filter((option): option is MetricOption => Boolean(option))
                .map(metricCheckbox)}
              <p className="mt-2 border-t border-gray-100 px-3 pb-2 pt-4 text-[11px] font-medium text-gray-400">
                System Metrics
              </p>
              {metricOrder
                .map((key) => SYSTEM_METRICS.find((option) => option.key === key))
                .filter((option): option is MetricOption => Boolean(option))
                .map(metricCheckbox)}
            </div>
          </aside>
        </>
      ) : null}
    </section>
  );
}
