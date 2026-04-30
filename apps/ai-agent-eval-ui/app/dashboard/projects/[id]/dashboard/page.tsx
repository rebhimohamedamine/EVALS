import { Bell, Search } from "lucide-react";

import { Button } from "@/components/ui/button";
import { fetchProjectObservabilityTraces, getProjectNameFromId } from "@/lib/api/dashboard";

type ProjectDashboardPageProps = {
  params: {
    id: string;
  };
  searchParams?: Record<string, string | string[] | undefined>;
};

type VolumePoint = {
  label: string;
  traces: number;
  errors: number;
};

type MetricSnapshot = {
  totalTraces: number;
  successRate: number;
  p50: number;
  p95: number;
  avgTokens: number;
  errorCount: number;
};

type MetricDelta = {
  totalTraces: number | null;
  successRate: number | null;
  p50: number | null;
  p95: number | null;
  avgTokens: number | null;
  errorCount: number | null;
};

type TrendType = "bar" | "line";
type TrendSeries = "both" | "traces" | "errors";
type StatusType = "donut" | "pie";
type LatencyType = "bar" | "line";
type ToolsType = "bar" | "pie";

const LOOKBACK_OPTIONS = ["24h", "7d", "14d", "30d", "all"] as const;
const LIMIT_OPTIONS = [50, 100, 200, 500] as const;

function formatVolumeBucketLabel(timestampMs: number, minTimeMs: number, maxTimeMs: number) {
  const rangeMs = Math.max(1, maxTimeMs - minTimeMs);
  const spansMultipleYears = new Date(minTimeMs).getFullYear() !== new Date(maxTimeMs).getFullYear();

  if (rangeMs <= 2 * 24 * 60 * 60 * 1000) {
    return new Date(timestampMs).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  if (rangeMs <= 120 * 24 * 60 * 60 * 1000) {
    return new Date(timestampMs).toLocaleDateString([], {
      day: "2-digit",
      month: "short",
      ...(spansMultipleYears ? { year: "2-digit" } : {}),
    });
  }

  if (rangeMs <= 3 * 365 * 24 * 60 * 60 * 1000) {
    return new Date(timestampMs).toLocaleDateString([], {
      month: "short",
      year: "numeric",
    });
  }

  return new Date(timestampMs).getFullYear().toString();
}

function toSingleValue(value: string | string[] | undefined) {
  if (Array.isArray(value)) {
    return value[0];
  }

  return value;
}

function parseLookback(value: string | string[] | undefined) {
  const single = toSingleValue(value);
  if (!single) {
    return "14d";
  }

  return LOOKBACK_OPTIONS.includes(single as (typeof LOOKBACK_OPTIONS)[number]) ? single : "14d";
}

function parseLimit(value: string | string[] | undefined) {
  const single = toSingleValue(value);
  const parsed = Number.parseInt(single ?? "", 10);

  return LIMIT_OPTIONS.includes(parsed as (typeof LIMIT_OPTIONS)[number]) ? parsed : 50;
}

function parseTrendType(value: string | string[] | undefined): TrendType {
  return toSingleValue(value) === "line" ? "line" : "bar";
}

function parseTrendSeries(value: string | string[] | undefined): TrendSeries {
  const single = toSingleValue(value);
  if (single === "traces" || single === "errors") {
    return single;
  }

  return "both";
}

function parseStatusType(value: string | string[] | undefined): StatusType {
  return toSingleValue(value) === "pie" ? "pie" : "donut";
}

function parseLatencyType(value: string | string[] | undefined): LatencyType {
  return toSingleValue(value) === "line" ? "line" : "bar";
}

function parseToolsType(value: string | string[] | undefined): ToolsType {
  return toSingleValue(value) === "pie" ? "pie" : "bar";
}

function parseLookbackMs(lookback: string) {
  if (lookback === "all") {
    return null;
  }

  if (lookback.endsWith("h")) {
    const hours = Number.parseInt(lookback.slice(0, -1), 10);
    return Number.isNaN(hours) ? null : hours * 60 * 60 * 1000;
  }

  if (lookback.endsWith("d")) {
    const days = Number.parseInt(lookback.slice(0, -1), 10);
    return Number.isNaN(days) ? null : days * 24 * 60 * 60 * 1000;
  }

  return null;
}

function percentile(values: number[], ratio: number) {
  if (values.length === 0) {
    return 0;
  }

  const sorted = [...values].sort((left, right) => left - right);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(ratio * sorted.length) - 1));
  return sorted[index];
}

function formatDurationSeconds(durationMs: number) {
  return `${(durationMs / 1000).toFixed(1)}s`;
}

function formatPercentage(value: number) {
  return `${value.toFixed(1)}%`;
}

function formatDelta(value: number | null, suffix = "%") {
  if (value === null || Number.isNaN(value) || !Number.isFinite(value)) {
    return "vs prev n/a";
  }

  const sign = value >= 0 ? "+" : "";
  return `${sign}${value.toFixed(1)}${suffix}`;
}

function buildVolumeSeries(createdAtValues: string[], statusValues: Array<"ok" | "error">, bucketCount = 12) {
  if (createdAtValues.length === 0) {
    return [] as VolumePoint[];
  }

  const parsedTimes = createdAtValues.map((value) => Date.parse(value)).filter((value) => !Number.isNaN(value));
  if (parsedTimes.length === 0) {
    return [] as VolumePoint[];
  }

  const minTime = Math.min(...parsedTimes);
  const maxTime = Math.max(...parsedTimes);
  const range = Math.max(1, maxTime - minTime);
  const effectiveBuckets = Math.max(1, Math.min(bucketCount, createdAtValues.length));
  const bucketSize = Math.max(1, Math.ceil(range / effectiveBuckets));

  const buckets = Array.from({ length: effectiveBuckets }, (_, index) => {
    const bucketStart = minTime + index * bucketSize;
    return {
      traces: 0,
      errors: 0,
      label: formatVolumeBucketLabel(bucketStart, minTime, maxTime),
    };
  });

  createdAtValues.forEach((createdAt, index) => {
    const parsed = Date.parse(createdAt);
    if (Number.isNaN(parsed)) {
      return;
    }

    const rawIndex = Math.floor((parsed - minTime) / bucketSize);
    const bucketIndex = Math.max(0, Math.min(effectiveBuckets - 1, rawIndex));
    buckets[bucketIndex].traces += 1;

    if (statusValues[index] === "error") {
      buckets[bucketIndex].errors += 1;
    }
  });

  return buckets;
}

function buildLinePoints(values: number[], width: number, height: number, padding = 20) {
  if (values.length === 0) {
    return "";
  }

  const maxValue = Math.max(1, ...values);
  const xStep = values.length > 1 ? (width - padding * 2) / (values.length - 1) : 0;

  return values
    .map((value, index) => {
      const x = padding + index * xStep;
      const y = height - padding - (value / maxValue) * (height - padding * 2);
      return `${x},${y}`;
    })
    .join(" ");
}

function computeMetrics(traces: Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>): MetricSnapshot {
  const totalTraces = traces.length;
  const successCount = traces.filter((trace) => trace.status === "ok").length;
  const errorCount = traces.filter((trace) => trace.status === "error").length;
  const successRate = totalTraces > 0 ? (successCount / totalTraces) * 100 : 0;
  const durationValues = traces.map((trace) => trace.durationMs);

  return {
    totalTraces,
    successRate,
    p50: percentile(durationValues, 0.5),
    p95: percentile(durationValues, 0.95),
    avgTokens:
      totalTraces > 0
        ? Math.round(traces.reduce((total, trace) => total + trace.totalTokens, 0) / totalTraces)
        : 0,
    errorCount,
  };
}

function computeDelta(currentValue: number, previousValue: number) {
  if (previousValue <= 0) {
    return null;
  }

  return ((currentValue - previousValue) / previousValue) * 100;
}

function buildLatencyBins(durationsMs: number[]) {
  const bins = [
    { label: "< 500ms", count: 0 },
    { label: "500ms - 1s", count: 0 },
    { label: "1s - 3s", count: 0 },
    { label: "3s - 5s", count: 0 },
    { label: "> 5s", count: 0 },
  ];

  for (const durationMs of durationsMs) {
    if (durationMs < 500) {
      bins[0].count += 1;
    } else if (durationMs < 1000) {
      bins[1].count += 1;
    } else if (durationMs < 3000) {
      bins[2].count += 1;
    } else if (durationMs < 5000) {
      bins[3].count += 1;
    } else {
      bins[4].count += 1;
    }
  }

  return bins;
}

function sortByTimeDesc<T extends { createdAt: string }>(items: T[]) {
  return [...items].sort((left, right) => Date.parse(right.createdAt) - Date.parse(left.createdAt));
}

export default async function ProjectDashboardPage({ params, searchParams = {} }: ProjectDashboardPageProps) {
  const lookback = parseLookback(searchParams.lookback);
  const limit = parseLimit(searchParams.limit);
  const trendType = parseTrendType(searchParams.trendType);
  const trendSeries = parseTrendSeries(searchParams.trendSeries);
  const statusType = parseStatusType(searchParams.statusType);
  const latencyType = parseLatencyType(searchParams.latencyType);
  const toolsType = parseToolsType(searchParams.toolsType);

  const lookbackMs = parseLookbackMs(lookback);

  let allTraces = [] as Awaited<ReturnType<typeof fetchProjectObservabilityTraces>>;

  try {
    allTraces = await fetchProjectObservabilityTraces(params.id, {
      lookback: "all",
      limit: 2000,
    });
  } catch {
    allTraces = [];
  }

  const now = Date.now();
  const sortedAll = sortByTimeDesc(allTraces);

  const currentWindowRaw = lookbackMs
    ? sortedAll.filter((trace) => {
        const parsed = Date.parse(trace.createdAt);
        return !Number.isNaN(parsed) && parsed >= now - lookbackMs;
      })
    : sortedAll;

  const traces = currentWindowRaw.slice(0, limit);

  const previousWindowRaw = lookbackMs
    ? sortedAll.filter((trace) => {
        const parsed = Date.parse(trace.createdAt);
        return !Number.isNaN(parsed) && parsed < now - lookbackMs && parsed >= now - lookbackMs * 2;
      })
    : [];

  const previousWindowTraces = previousWindowRaw.slice(0, limit);

  const projectName = getProjectNameFromId(params.id);
  const current = computeMetrics(traces);
  const previous = computeMetrics(previousWindowTraces);

  const delta: MetricDelta = {
    totalTraces: computeDelta(current.totalTraces, previous.totalTraces),
    successRate: computeDelta(current.successRate, previous.successRate),
    p50: computeDelta(current.p50, previous.p50),
    p95: computeDelta(current.p95, previous.p95),
    avgTokens: computeDelta(current.avgTokens, previous.avgTokens),
    errorCount: computeDelta(current.errorCount, previous.errorCount),
  };

  const volumeSeries = buildVolumeSeries(
    traces.map((trace) => trace.createdAt),
    traces.map((trace) => trace.status),
  ).slice(-6);

  const maxTrend = Math.max(1, ...volumeSeries.map((point) => Math.max(point.traces, point.errors)));
  const tracesLine = buildLinePoints(volumeSeries.map((point) => point.traces), 680, 220, 22);
  const errorsLine = buildLinePoints(volumeSeries.map((point) => point.errors), 680, 220, 22);

  const durationSeries = traces.map((trace) => trace.durationMs).slice(-10);
  const latencyLine = buildLinePoints(durationSeries, 460, 180, 18);

  const toolUsage = traces
    .flatMap((trace) => trace.toolCalls)
    .reduce<Record<string, number>>((acc, toolName) => {
      acc[toolName] = (acc[toolName] ?? 0) + 1;
      return acc;
    }, {});
  const topTools = Object.entries(toolUsage)
    .sort((left, right) => right[1] - left[1])
    .slice(0, 5);
  const topToolTotal = topTools.reduce((sum, [, count]) => sum + count, 0);
  const maxToolCount = Math.max(1, ...topTools.map(([, count]) => count));

  const latencyBins = buildLatencyBins(traces.map((trace) => trace.durationMs));
  const maxLatencyBin = Math.max(1, ...latencyBins.map((bin) => bin.count));
  const latencyLineFromBins = buildLinePoints(latencyBins.map((bin) => bin.count), 440, 180, 18);

  const okSlice = current.successRate;
  const errSlice = Math.max(0, 100 - okSlice);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
            <Search className="h-4 w-4 text-slate-400" />
            <span className="text-sm text-slate-500">Search...</span>
          </div>

          <div className="flex items-center gap-3 text-sm text-slate-600">
            <Bell className="h-4 w-4 text-slate-400" />
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-violet-100 font-semibold text-violet-700">
              A
            </span>
            {projectName}
          </div>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-3xl font-bold text-slate-900">{current.totalTraces.toLocaleString()}</p>
          <p className="mt-1 text-sm text-slate-500">Total Traces</p>
          <p className="mt-1 text-xs text-slate-400">{formatDelta(delta.totalTraces)}</p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-3xl font-bold text-slate-900">{formatPercentage(current.successRate)}</p>
          <p className="mt-1 text-sm text-slate-500">Success Rate</p>
          <p className="mt-1 text-xs text-slate-400">{formatDelta(delta.successRate)}</p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-3xl font-bold text-slate-900">{formatDurationSeconds(current.p95)}</p>
          <p className="mt-1 text-sm text-slate-500">P95 Latency</p>
          <p className="mt-1 text-xs text-slate-400">{formatDelta(delta.p95)}</p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <p className="text-3xl font-bold text-slate-900">{current.errorCount.toLocaleString()}</p>
          <p className="mt-1 text-sm text-slate-500">Errors</p>
          <p className="mt-1 text-xs text-slate-400">{formatDelta(delta.errorCount)}</p>
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-[2.2fr,1fr]">
        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <form method="get" className="mb-3 flex flex-wrap items-end gap-2">
            <h3 className="mr-2 text-lg font-semibold text-slate-800">Traces vs Errors Trend</h3>
            <select name="lookback" defaultValue={lookback} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
              {LOOKBACK_OPTIONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
            <select name="limit" defaultValue={String(limit)} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
              {LIMIT_OPTIONS.map((option) => (
                <option key={option} value={option}>{option}</option>
              ))}
            </select>
            <select name="trendType" defaultValue={trendType} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
              <option value="bar">Bar</option>
              <option value="line">Line</option>
            </select>
            <select name="trendSeries" defaultValue={trendSeries} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
              <option value="both">Both</option>
              <option value="traces">Traces</option>
              <option value="errors">Errors</option>
            </select>
            <input type="hidden" name="statusType" value={statusType} />
            <input type="hidden" name="latencyType" value={latencyType} />
            <input type="hidden" name="toolsType" value={toolsType} />
            <Button type="submit" size="sm" className="h-8 rounded-lg bg-violet-600 px-3 text-xs hover:bg-violet-700">Apply</Button>
          </form>

          {trendType === "bar" ? (
            <svg viewBox="0 0 700 260" className="w-full">
              {Array.from({ length: 4 }).map((_, index) => {
                const y = 40 + index * 52;
                return <line key={y} x1="60" y1={y} x2="660" y2={y} stroke="#e2e8f0" strokeDasharray="3 5" />;
              })}

              {volumeSeries.map((point, index) => {
                const gap = 98;
                const x = 90 + index * gap;
                const barWidth = 14;
                const tracesHeight = (point.traces / maxTrend) * 150;
                const errorsHeight = (point.errors / maxTrend) * 150;

                return (
                  <g key={`${point.label}-${index}`}>
                    {trendSeries !== "errors" ? (
                      <rect x={x} y={210 - tracesHeight} width={barWidth} height={tracesHeight} rx="6" fill="#6d28d9">
                        <title>{`${point.label}: ${point.traces} traces`}</title>
                      </rect>
                    ) : null}

                    {trendSeries !== "traces" ? (
                      <rect
                        x={x + (trendSeries === "both" ? 22 : 0)}
                        y={210 - errorsHeight}
                        width={barWidth}
                        height={errorsHeight}
                        rx="6"
                        fill="#64748b"
                      >
                        <title>{`${point.label}: ${point.errors} errors`}</title>
                      </rect>
                    ) : null}

                    <text x={x + 8} y={236} textAnchor="middle" className="fill-slate-500 text-[12px]">{point.label}</text>
                  </g>
                );
              })}
            </svg>
          ) : (
            <svg viewBox="0 0 700 260" className="w-full">
              {Array.from({ length: 4 }).map((_, index) => {
                const y = 40 + index * 52;
                return <line key={y} x1="30" y1={y} x2="670" y2={y} stroke="#e2e8f0" strokeDasharray="3 5" />;
              })}

              {trendSeries !== "errors" ? (
                <polyline fill="none" stroke="#6d28d9" strokeWidth="3" points={tracesLine} strokeLinecap="round" />
              ) : null}
              {trendSeries !== "traces" ? (
                <polyline fill="none" stroke="#64748b" strokeWidth="3" points={errorsLine} strokeLinecap="round" strokeDasharray="6 6" />
              ) : null}
            </svg>
          )}
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <form method="get" className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-lg font-semibold text-slate-800">Status Breakdown</h3>
            <div className="flex items-center gap-2">
              <select name="statusType" defaultValue={statusType} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
                <option value="donut">Donut</option>
                <option value="pie">Pie</option>
              </select>
              <input type="hidden" name="lookback" value={lookback} />
              <input type="hidden" name="limit" value={String(limit)} />
              <input type="hidden" name="trendType" value={trendType} />
              <input type="hidden" name="trendSeries" value={trendSeries} />
              <input type="hidden" name="latencyType" value={latencyType} />
              <input type="hidden" name="toolsType" value={toolsType} />
              <Button type="submit" size="sm" className="h-8 rounded-lg bg-violet-600 px-3 text-xs hover:bg-violet-700">Apply</Button>
            </div>
          </form>

          <div className="mt-4 flex flex-col items-center">
            <div
              className="relative h-40 w-40 rounded-full"
              style={{ background: `conic-gradient(#6d28d9 0 ${okSlice}%, #94a3b8 ${okSlice}% 100%)` }}
              title={`Ok ${okSlice.toFixed(1)}% / Error ${errSlice.toFixed(1)}%`}
            >
              {statusType === "donut" ? <div className="absolute inset-[24px] rounded-full bg-white" /> : null}
            </div>

            <div className="mt-4 w-full space-y-2 text-sm">
              <p className="flex items-center gap-2 text-slate-700"><span className="h-2.5 w-2.5 rounded-full bg-violet-700" /> Ok {formatPercentage(okSlice)}</p>
              <p className="flex items-center gap-2 text-slate-700"><span className="h-2.5 w-2.5 rounded-full bg-slate-400" /> Error {formatPercentage(errSlice)}</p>
            </div>
          </div>
        </article>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <form method="get" className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-lg font-semibold text-slate-800">Latency</h3>
            <div className="flex items-center gap-2">
              <select name="latencyType" defaultValue={latencyType} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
                <option value="bar">Bar</option>
                <option value="line">Line</option>
              </select>
              <input type="hidden" name="lookback" value={lookback} />
              <input type="hidden" name="limit" value={String(limit)} />
              <input type="hidden" name="trendType" value={trendType} />
              <input type="hidden" name="trendSeries" value={trendSeries} />
              <input type="hidden" name="statusType" value={statusType} />
              <input type="hidden" name="toolsType" value={toolsType} />
              <Button type="submit" size="sm" className="h-8 rounded-lg bg-violet-600 px-3 text-xs hover:bg-violet-700">Apply</Button>
            </div>
          </form>

          {latencyType === "bar" ? (
            <div className="space-y-3">
              {latencyBins.map((bin) => (
                <div key={bin.label} className="grid grid-cols-[120px,1fr,36px] items-center gap-2 text-sm">
                  <span className="text-slate-600">{bin.label}</span>
                  <div className="h-3 rounded-full bg-slate-100">
                    <div className="h-3 rounded-full bg-violet-600" style={{ width: `${(bin.count / maxLatencyBin) * 100}%` }} />
                  </div>
                  <span className="text-right text-slate-700">{bin.count}</span>
                </div>
              ))}
            </div>
          ) : (
            <svg viewBox="0 0 460 190" className="w-full">
              {Array.from({ length: 4 }).map((_, index) => {
                const y = 24 + index * 40;
                return <line key={y} x1="20" y1={y} x2="440" y2={y} stroke="#e2e8f0" strokeDasharray="3 5" />;
              })}
              <polyline fill="none" stroke="#6d28d9" strokeWidth="3" points={latencyLineFromBins} strokeLinecap="round" />
            </svg>
          )}

          <p className="mt-3 text-xs text-slate-500">P50 {formatDurationSeconds(current.p50)} • Avg tokens {current.avgTokens.toLocaleString()} ({formatDelta(delta.avgTokens)})</p>
        </article>

        <article className="rounded-2xl border border-slate-200 bg-white p-4">
          <form method="get" className="mb-3 flex items-center justify-between gap-2">
            <h3 className="text-lg font-semibold text-slate-800">Top Tools</h3>
            <div className="flex items-center gap-2">
              <select name="toolsType" defaultValue={toolsType} className="h-8 rounded-lg border border-slate-200 bg-white px-2 text-xs text-slate-700">
                <option value="bar">Bar</option>
                <option value="pie">Pie</option>
              </select>
              <input type="hidden" name="lookback" value={lookback} />
              <input type="hidden" name="limit" value={String(limit)} />
              <input type="hidden" name="trendType" value={trendType} />
              <input type="hidden" name="trendSeries" value={trendSeries} />
              <input type="hidden" name="statusType" value={statusType} />
              <input type="hidden" name="latencyType" value={latencyType} />
              <Button type="submit" size="sm" className="h-8 rounded-lg bg-violet-600 px-3 text-xs hover:bg-violet-700">Apply</Button>
            </div>
          </form>

          {toolsType === "bar" ? (
            <div className="space-y-3">
              {topTools.length > 0 ? (
                topTools.map(([toolName, count]) => (
                  <div key={toolName} className="grid grid-cols-[160px,1fr,34px] items-center gap-2 text-sm">
                    <span className="truncate text-slate-700" title={toolName}>{toolName}</span>
                    <div className="h-3 rounded-full bg-slate-100">
                      <div className="h-3 rounded-full bg-violet-600" style={{ width: `${(count / maxToolCount) * 100}%` }} />
                    </div>
                    <span className="text-right text-slate-700">{count}</span>
                  </div>
                ))
              ) : (
                <p className="text-sm text-slate-500">No tool calls available.</p>
              )}
            </div>
          ) : topTools.length > 0 ? (
            <div className="mt-2 flex items-start gap-5">
              <div
                className="h-36 w-36 rounded-full"
                style={{
                  background: `conic-gradient(#6d28d9 0 ${topToolTotal > 0 ? (topTools[0][1] / topToolTotal) * 100 : 0}%, #8b5cf6 ${topToolTotal > 0 ? (topTools[0][1] / topToolTotal) * 100 : 0}% ${topToolTotal > 0 ? ((topTools[0][1] + (topTools[1]?.[1] ?? 0)) / topToolTotal) * 100 : 0}%, #a78bfa ${topToolTotal > 0 ? ((topTools[0][1] + (topTools[1]?.[1] ?? 0)) / topToolTotal) * 100 : 0}% 100%)`,
                }}
              />
              <div className="space-y-2 text-sm text-slate-600">
                {topTools.map(([toolName, count]) => (
                  <p key={toolName} className="flex items-center justify-between gap-3">
                    <span className="truncate" title={toolName}>{toolName}</span>
                    <span className="font-semibold text-slate-800">{count}</span>
                  </p>
                ))}
              </div>
            </div>
          ) : (
            <p className="text-sm text-slate-500">No tool calls available.</p>
          )}
        </article>
      </section>
    </div>
  );
}
