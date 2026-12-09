"use client";

import { useEffect, useState } from "react";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import {
  loadDashboardMetricSeries,
  parseMetricLookup,
  type MetricSeriesResult,
} from "@/lib/dashboard-metric-data";
import type {
  DashboardAggregation,
  DashboardAnalysisMode,
  DashboardChartType,
} from "@/types/dashboard-record";

const SERIES_COLORS = [
  "#3B82F6",
  "#EC4899",
  "#EAB308",
  "#10B981",
  "#8B5CF6",
  "#F97316",
];

type ChartSeries = {
  key: string;
  label: string;
};

type DashboardChartPreviewProps = {
  title: string;
  metricId: string;
  metricName: string;
  chartType: DashboardChartType;
  aggregation: DashboardAggregation;
  analysisMode: DashboardAnalysisMode;
  series: ChartSeries[];
};

function aggregationLabel(aggregation: DashboardAggregation) {
  return aggregation.toUpperCase();
}

export function DashboardChartPreview({
  title,
  metricId,
  metricName,
  chartType,
  aggregation,
  analysisMode,
  series,
}: DashboardChartPreviewProps) {
  const [result, setResult] = useState<MetricSeriesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const projectSignature = JSON.stringify(series);

  useEffect(() => {
    let cancelled = false;
    const lookup = parseMetricLookup(metricId, metricName);
    const projects = (JSON.parse(projectSignature) as ChartSeries[]).map(
      (item) => ({
        projectId: item.key,
        name: item.label,
      }),
    );

    setLoading(true);
    setError(null);

    void loadDashboardMetricSeries({
      projects,
      metricKey: lookup.metricKey,
      metricName,
      level: lookup.level,
      aggregation,
      analysisMode,
    })
      .then((next) => {
        if (!cancelled) {
          setResult(next);
          setLoading(false);
        }
      })
      .catch((loadError) => {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Failed to load metric data",
          );
          setResult(null);
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [aggregation, analysisMode, metricId, metricName, projectSignature]);

  const seriesKeys = result?.seriesKeys ?? [];
  const seriesLabels = result?.seriesLabels ?? {};
  const missingProjects =
    result?.projectStatuses.filter((status) => status.status !== "ok") ?? [];
  const data = result?.points ?? [];
  const summary = result?.summary;

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="shrink-0 border-b border-gray-200 px-4 py-3">
        <div className="mt-0.5 flex flex-wrap items-end justify-between gap-2">
          <div>
            <h3 className="text-sm font-semibold text-gray-950">
              {title || metricName}
            </h3>
            <p className="mt-0.5 text-xs text-gray-500">
              {metricName} ·{" "}
              {analysisMode === "compare" ? "Compare" : "Aggregate"} ·{" "}
              {aggregationLabel(aggregation)}
            </p>
          </div>
          <p className="text-lg font-semibold tabular-nums text-gray-950">
            {loading
              ? "…"
              : summary === null || summary === undefined
                ? "—"
                : summary.toLocaleString()}{" "}
            <span className="text-xs font-medium tracking-wide text-gray-400">
              {aggregationLabel(aggregation)}
            </span>
          </p>
        </div>
      </div>

      <div className="min-h-0 flex-1 px-2 py-3">
        {loading ? (
          <div className="flex h-full items-center justify-center text-sm text-gray-500">
            Loading metric values…
          </div>
        ) : error ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-red-600">
            {error}
          </div>
        ) : result?.source === "empty" ? (
          <div className="flex h-full items-center justify-center px-4 text-center text-sm text-gray-500">
            {result.detail ?? "No data"}
          </div>
        ) : (
          <ResponsiveContainer width="100%" height="100%">
            {chartType === "bar" ? (
              <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#9CA3AF", fontSize: 11 }}
                />
                <YAxis tick={{ fill: "#9CA3AF", fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {seriesKeys.map((key, index) => (
                  <Bar
                    key={key}
                    dataKey={key}
                    name={seriesLabels[key] ?? key}
                    fill={SERIES_COLORS[index % SERIES_COLORS.length]}
                    radius={[4, 4, 0, 0]}
                  />
                ))}
              </BarChart>
            ) : chartType === "area" ? (
              <AreaChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#9CA3AF", fontSize: 11 }}
                />
                <YAxis tick={{ fill: "#9CA3AF", fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {seriesKeys.map((key, index) => (
                  <Area
                    key={key}
                    type="monotone"
                    dataKey={key}
                    name={seriesLabels[key] ?? key}
                    stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                    fill={SERIES_COLORS[index % SERIES_COLORS.length]}
                    fillOpacity={0.15}
                    strokeWidth={2}
                  />
                ))}
              </AreaChart>
            ) : (
              <LineChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E5E7EB" />
                <XAxis
                  dataKey="label"
                  tick={{ fill: "#9CA3AF", fontSize: 11 }}
                />
                <YAxis tick={{ fill: "#9CA3AF", fontSize: 11 }} />
                <Tooltip />
                <Legend />
                {seriesKeys.map((key, index) => (
                  <Line
                    key={key}
                    type="monotone"
                    dataKey={key}
                    name={seriesLabels[key] ?? key}
                    stroke={SERIES_COLORS[index % SERIES_COLORS.length]}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            )}
          </ResponsiveContainer>
        )}
      </div>

      {missingProjects.length > 0 ? (
        <p
          className="shrink-0 border-t border-amber-100 bg-amber-50 px-4 py-2 text-xs text-amber-800"
          data-test="dashboard-missing-projects"
        >
          {missingProjects
            .map((status) =>
              status.status === "error"
                ? `${status.name}: failed to load`
                : `${status.name}: no scored results for this metric`,
            )
            .join(" · ")}
        </p>
      ) : null}

      <p className="shrink-0 border-t border-gray-100 px-4 py-2 text-xs text-gray-400">
        {result?.source === "live"
          ? "Live metric values"
          : "Waiting for scored metric results"}
      </p>
    </div>
  );
}
