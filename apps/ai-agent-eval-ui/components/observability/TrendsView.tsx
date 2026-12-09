"use client";

import {
  CalendarDays,
  ChevronDown,
  Filter,
  GripVertical,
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
} from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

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

type TrendRange = "24h" | "7d" | "30d" | "all";
type TrendSectionId = "glance" | "system" | "quality";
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
  format: "percent" | "number" | "duration" | "currency";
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
  { key: "sessions", label: "Conversations", description: "Distinct sessions over time.", format: "number" },
  { key: "traces", label: "Traces", description: "Trace volume over time.", format: "number" },
  { key: "errors", label: "Errors", description: "Traces ending in error.", format: "number" },
  { key: "avg_latency", label: "Average latency", description: "Average trace duration.", format: "duration" },
  { key: "total_tokens", label: "Total tokens", description: "All recorded tokens.", format: "number" },
  { key: "estimated_cost", label: "Estimated cost", description: "Estimated token cost in USD.", format: "currency" },
  { key: "input_tokens", label: "Input tokens", description: "Recorded prompt and input tokens.", format: "number" },
  { key: "output_tokens", label: "Output tokens", description: "Recorded completion and output tokens.", format: "number" },
  { key: "spans", label: "Spans", description: "Total spans over time.", format: "number" },
  { key: "tool_calls", label: "Tool calls", description: "Observed tool calls.", format: "number" },
];

const DEFAULT_HIDDEN_METRICS = new Set([
  "input_tokens",
  "output_tokens",
  "spans",
  "tool_calls",
  "tool_selection_quality",
  "tool_reliability",
]);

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

function formatCount(value: number) {
  return value.toLocaleString("en-US");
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
  if (format === "currency") {
    if (value === 0) return "$0.00";
    if (value < 1) return `$${value.toFixed(4)}`;
    return `$${value.toFixed(2)}`;
  }
  return formatCount(Math.round(value));
}

function estimateCostUsd(model: string, tokens: number) {
  const normalized = model.toLowerCase();
  const ratePerThousand =
    normalized.includes("gpt-4") || normalized.includes("claude")
      ? 0.015
      : normalized.includes("gpt-3.5") || normalized.includes("haiku")
        ? 0.002
        : 0.005;
  return (tokens / 1000) * ratePerThousand;
}

function resolvedTokenCount(
  trace: ObservabilityTrace,
  detail: DashboardTraceDetail | undefined,
) {
  if (trace.totalTokens > 0) return trace.totalTokens;
  const fromParts = (trace.promptTokens ?? 0) + (trace.completionTokens ?? 0);
  if (fromParts > 0) return fromParts;
  const counts = tokenCounts(detail);
  return counts.input + counts.output;
}

function resolvedCostUsd(
  trace: ObservabilityTrace,
  detail: DashboardTraceDetail | undefined,
) {
  if (typeof trace.costUsd === "number" && Number.isFinite(trace.costUsd)) {
    return trace.costUsd;
  }
  const tokens = resolvedTokenCount(trace, detail);
  return tokens > 0 ? estimateCostUsd(trace.model, tokens) : 0;
}

function conversationId(
  trace: ObservabilityTrace,
  detailMetricsByTraceId: Record<string, TraceDetailMetrics>,
) {
  return detailMetricsByTraceId[trace.traceId]?.sessionId || trace.sessionId;
}

function chartKind(option: MetricOption): "bar" | "line" | "area" {
  if (option.format === "percent" || option.format === "duration") return "line";
  if (option.format === "currency" || option.key === "total_tokens") return "area";
  return "bar";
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
        bucket.traces.map((trace) => conversationId(trace, detailMetricsByTraceId)),
      ).size;
    }
    if (metricKey === "total_tokens") {
      value = bucket.traces.reduce(
        (total, trace) =>
          total + resolvedTokenCount(trace, traceDetailsByTraceId[trace.traceId]),
        0,
      );
    }
    if (metricKey === "input_tokens" || metricKey === "output_tokens") {
      value = bucket.traces.reduce((total, trace) => {
        const counts = tokenCounts(traceDetailsByTraceId[trace.traceId]);
        const fallback =
          metricKey === "input_tokens"
            ? (trace.promptTokens ?? 0)
            : (trace.completionTokens ?? 0);
        const fromSpans = metricKey === "input_tokens" ? counts.input : counts.output;
        return total + (fromSpans > 0 ? fromSpans : fallback);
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
    if (metricKey === "estimated_cost") {
      value = bucket.traces.reduce(
        (total, trace) =>
          total + resolvedCostUsd(trace, traceDetailsByTraceId[trace.traceId]),
        0,
      );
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
  return formatValue(value, option.format);
}

const CHART_COLOR = "#5158E0";

function TrendChart({
  points,
  option,
}: {
  points: TrendPoint[];
  option: MetricOption;
}) {
  const available = points.filter((point) => point.count > 0);
  const kind = chartKind(option);
  const data = available.map((point) => ({
    label: point.label,
    value: point.value,
    count: point.count,
  }));

  if (available.length === 0) {
    return (
      <div className="flex h-44 items-center justify-center text-[13px] text-gray-500">
        No data for this period
      </div>
    );
  }

  const yTicks = option.format === "percent" ? [0, 0.5, 1] : undefined;

  return (
    <div className="mt-4 h-44" role="img" aria-label={`${option.label} trend chart`}>
      <ResponsiveContainer width="100%" height={176}>
        {kind === "bar" ? (
          <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#E5E7EB" strokeDasharray="0" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              width={48}
              tickFormatter={(value: number) => formatValue(value, option.format)}
              allowDecimals={option.format !== "number"}
            />
            <Tooltip
              cursor={{ fill: "rgba(81, 88, 224, 0.06)" }}
              content={({ active, payload, label }) =>
                active && payload?.[0] ? (
                  <div className="rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-sm">
                    <p className="text-gray-500">{String(label)}</p>
                    <p className="mt-0.5 font-medium text-gray-900">
                      {formatValue(Number(payload[0].value), option.format)}
                    </p>
                  </div>
                ) : null
              }
            />
            <Bar dataKey="value" fill={CHART_COLOR} radius={[4, 4, 0, 0]} maxBarSize={36} />
          </BarChart>
        ) : kind === "area" ? (
          <AreaChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id={`fill-${option.key}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={CHART_COLOR} stopOpacity={0.28} />
                <stop offset="100%" stopColor={CHART_COLOR} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid vertical={false} stroke="#E5E7EB" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              width={48}
              tickFormatter={(value: number) => formatValue(value, option.format)}
            />
            <Tooltip
              content={({ active, payload, label }) =>
                active && payload?.[0] ? (
                  <div className="rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-sm">
                    <p className="text-gray-500">{String(label)}</p>
                    <p className="mt-0.5 font-medium text-gray-900">
                      {formatValue(Number(payload[0].value), option.format)}
                    </p>
                  </div>
                ) : null
              }
            />
            <Area
              type="monotone"
              dataKey="value"
              stroke={CHART_COLOR}
              strokeWidth={2}
              fill={`url(#fill-${option.key})`}
            />
          </AreaChart>
        ) : (
          <LineChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid vertical={false} stroke="#E5E7EB" />
            <XAxis
              dataKey="label"
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              interval="preserveStartEnd"
            />
            <YAxis
              tick={{ fontSize: 11, fill: "#6B7280" }}
              tickLine={false}
              axisLine={false}
              width={48}
              domain={option.format === "percent" ? [0, 1] : ["auto", "auto"]}
              ticks={yTicks}
              tickFormatter={(value: number) => formatValue(value, option.format)}
            />
            <Tooltip
              content={({ active, payload, label }) =>
                active && payload?.[0] ? (
                  <div className="rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-sm">
                    <p className="text-gray-500">{String(label)}</p>
                    <p className="mt-0.5 font-medium text-gray-900">
                      {formatValue(Number(payload[0].value), option.format)}
                    </p>
                  </div>
                ) : null
              }
            />
            <Line
              type="monotone"
              dataKey="value"
              stroke={CHART_COLOR}
              strokeWidth={2}
              dot={{ r: 3, fill: CHART_COLOR, stroke: "#fff", strokeWidth: 1.5 }}
              activeDot={{ r: 5 }}
            />
          </LineChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}

function TrendSection({
  id,
  title,
  open,
  onToggle,
  children,
}: {
  id: TrendSectionId;
  title: string;
  open: boolean;
  onToggle: (id: TrendSectionId) => void;
  children: React.ReactNode;
}) {
  return (
    <section className="border-b border-gray-200 last:border-b-0">
      <button
        type="button"
        onClick={() => onToggle(id)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 py-3 text-left text-sm font-medium text-gray-900"
      >
        <ChevronDown
          className={cn(
            "h-4 w-4 shrink-0 text-gray-500 transition-transform",
            !open && "-rotate-90",
          )}
        />
        {title}
      </button>
      {open ? <div className="pb-5">{children}</div> : null}
    </section>
  );
}

function ChartGrid({
  series,
}: {
  series: Array<{ option: MetricOption; points: TrendPoint[] }>;
}) {
  if (series.length === 0) {
    return (
      <div className="flex h-32 items-center justify-center rounded-lg border border-gray-200/80 bg-white text-[13px] text-gray-500">
        No charts selected
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
      {series.map(({ option, points }) => (
        <article
          key={option.key}
          className="min-w-0 rounded-xl border border-gray-200 bg-white p-4"
        >
          <div className="flex items-start justify-between gap-3">
            <h3 className="text-sm font-medium text-gray-900">{option.label}</h3>
            <span className="shrink-0 text-sm text-gray-500">{aggregateLabel(points, option)}</span>
          </div>
          <TrendChart points={points} option={option} />
        </article>
      ))}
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
  const [openSections, setOpenSections] = useState<Record<TrendSectionId, boolean>>({
    glance: true,
    system: false,
    quality: false,
  });
  const [range, setRange] = useState<TrendRange>("all");
  const [groupBy, setGroupBy] = useState<GroupBy>("auto");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [visibilityOpen, setVisibilityOpen] = useState(false);
  const [hiddenMetricKeys, setHiddenMetricKeys] = useState<Set<string>>(
    () => new Set(DEFAULT_HIDDEN_METRICS),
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
  const qualitySeries = useMemo(() => {
    const byKey = new Map(
      qualityOptions.map((option) => [
        option.key,
        {
          option,
          points: pointsForQuality(buckets, option.key, metricValuesByView.traces),
        },
      ]),
    );
    return metricOrder
      .map((key) => byKey.get(key))
      .filter(
        (series): series is { option: MetricOption; points: TrendPoint[] } =>
          series != null && !hiddenMetricKeys.has(series.option.key),
      );
  }, [buckets, hiddenMetricKeys, metricOrder, metricValuesByView.traces, qualityOptions]);

  const systemSeries = useMemo(() => {
    const byKey = new Map(
      SYSTEM_METRICS.map((option) => [
        option.key,
        {
          option,
          points: pointsForSystem(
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
        (series): series is { option: MetricOption; points: TrendPoint[] } =>
          series != null && !hiddenMetricKeys.has(series.option.key),
      );
  }, [
    buckets,
    detailMetricsByTraceId,
    hiddenMetricKeys,
    metricOrder,
    traceDetailsByTraceId,
  ]);

  const conversationCount = new Set(
    visibleTraces.map((trace) => conversationId(trace, detailMetricsByTraceId)),
  ).size;
  const errorCount = visibleTraces.filter((trace) => trace.status === "error").length;
  const totalTokens = visibleTraces.reduce(
    (total, trace) =>
      total + resolvedTokenCount(trace, traceDetailsByTraceId[trace.traceId]),
    0,
  );
  const estimatedCost = visibleTraces.reduce(
    (total, trace) =>
      total + resolvedCostUsd(trace, traceDetailsByTraceId[trace.traceId]),
    0,
  );
  const summary = [
    {
      title: "Conversations",
      description: "Total number of conversations",
      value: formatCount(conversationCount),
    },
    {
      title: "Error rate",
      description: "Share of traces that failed",
      value:
        visibleTraces.length === 0
          ? "—"
          : formatValue(errorCount / visibleTraces.length, "percent"),
    },
    {
      title: "Tokens",
      description: "Total tokens",
      value: formatCount(totalTokens),
    },
    {
      title: "Estimated cost",
      description: "Total estimated cost sum",
      value: formatValue(estimatedCost, "currency"),
    },
    {
      title: "Traces",
      description: "Total trace count",
      value: formatCount(visibleTraces.length),
    },
  ];

  function toggleSection(id: TrendSectionId) {
    setOpenSections((current) => ({ ...current, [id]: !current[id] }));
  }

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
          className="h-3.5 w-3.5 rounded border-gray-300 accent-[#1F4B4A]"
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

      <div className="rounded-lg border border-gray-200/80 bg-white px-4">
        <TrendSection
          id="glance"
          title="At a glance"
          open={openSections.glance}
          onToggle={toggleSection}
        >
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5">
            {summary.map((item) => (
              <article key={item.title} className="overflow-hidden rounded-lg border border-gray-200">
                <p className="border-b border-gray-200 px-4 py-2 text-sm font-medium text-gray-900">
                  {item.title}
                </p>
                <div className="px-4 py-3">
                  <p className="text-[13px] text-gray-500">{item.description}</p>
                  <p className="mt-3 text-[28px] font-semibold leading-none text-gray-900">
                    {item.value}
                  </p>
                </div>
              </article>
            ))}
          </div>
        </TrendSection>

        <TrendSection
          id="system"
          title="Volume, latency & usage"
          open={openSections.system}
          onToggle={toggleSection}
        >
          <ChartGrid series={systemSeries} />
        </TrendSection>

        <TrendSection
          id="quality"
          title="Agent quality"
          open={openSections.quality}
          onToggle={toggleSection}
        >
          <ChartGrid series={qualitySeries} />
        </TrendSection>
      </div>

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
