"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  BarChart3,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Filter,
  FlaskConical,
  GitCompareArrows,
  Grid3X3,
  LineChart,
  MessageSquareText,
  Play,
  Search,
  Sparkles,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { BenchmarkRunsView } from "@/components/test-runs/BenchmarkRunsView";
import { SingleTurnRunDetail } from "@/components/test-runs/run-detail/SingleTurnRunDetail";
import { MultiTurnRunDetail } from "@/components/test-runs/run-detail/MultiTurnRunDetail";
import { fetchProjectTestRuns } from "@/lib/api/evaluation";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import { cn } from "@/lib/utils";
import type {
  TestRunSeries,
  TestRunsResponse,
  TestRunVersion,
} from "@/types/evaluation-run-series";

type TestRunsOverviewProps = {
  projectId: string;
  initialData: TestRunsResponse;
};

type RunTypeFilter = "all" | "single-turn" | "multi-turn" | "benchmark";
type DatePreset = "all" | "today" | "yesterday" | "7d" | "30d" | "3m" | "12m";
type BreakdownMode = "heatmap" | "bar" | "line";

const datePresets: Array<{ value: DatePreset; label: string }> = [
  { value: "all", label: "All time" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "3m", label: "3M" },
  { value: "12m", label: "12M" },
];

function startOfDay(date: Date) {
  const result = new Date(date);
  result.setHours(0, 0, 0, 0);
  return result;
}

function dateRange(preset: DatePreset): { from: number; to: number } | null {
  if (preset === "all") return null;
  const now = new Date();
  const today = startOfDay(now);
  if (preset === "today") {
    return { from: today.getTime(), to: now.getTime() };
  }
  if (preset === "yesterday") {
    const yesterday = new Date(today);
    yesterday.setDate(yesterday.getDate() - 1);
    return { from: yesterday.getTime(), to: today.getTime() - 1 };
  }
  const from = new Date(now);
  if (preset === "7d") from.setDate(from.getDate() - 7);
  if (preset === "30d") from.setDate(from.getDate() - 30);
  if (preset === "3m") from.setMonth(from.getMonth() - 3);
  if (preset === "12m") from.setMonth(from.getMonth() - 12);
  return { from: from.getTime(), to: now.getTime() };
}

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatRelativeTime(value: string) {
  const seconds = Math.round((new Date(value).getTime() - Date.now()) / 1000);
  const formatter = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  const ranges: Array<[Intl.RelativeTimeFormatUnit, number]> = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  for (const [unit, divisor] of ranges) {
    if (Math.abs(seconds) >= divisor) {
      return formatter.format(Math.round(seconds / divisor), unit);
    }
  }
  return formatter.format(seconds, "second");
}

function runTypeLabel(series: TestRunSeries) {
  if (series.sourceType === "benchmark") return "Benchmark";
  return series.turnType === "multi-turn" ? "Multi-turn" : "Single-turn";
}

function versionMatchesDate(version: TestRunVersion, preset: DatePreset) {
  const range = dateRange(preset);
  if (!range) return true;
  const timestamp = new Date(version.createdAt).getTime();
  return timestamp >= range.from && timestamp <= range.to;
}

function seriesMatchesType(series: TestRunSeries, filter: RunTypeFilter) {
  if (filter === "all") return true;
  if (filter === "benchmark") return series.sourceType === "benchmark";
  return series.turnType === filter && series.sourceType !== "benchmark";
}

function scoreColor(score: number) {
  if (score >= 0.8) return "bg-emerald-500";
  if (score >= 0.6) return "bg-amber-500";
  return "bg-rose-500";
}

// Cycled by order of first appearance among distinct agentVersions — stable
// enough for a session (the same model keeps the same color as the filter
// selection changes) without needing a fixed model->color registry.
const CHART_PALETTE = [
  "#2563eb", "#dc2626", "#16a34a", "#9333ea",
  "#ea580c", "#0891b2", "#db2777", "#65a30d",
];

function PerformanceChart({
  series,
}: {
  series: Array<TestRunSeries & { visibleVersions: TestRunVersion[] }>;
}) {
  const points = series
    .flatMap((item) =>
      item.visibleVersions.map((version) => ({
        ...version,
        identifier: item.identifier,
      })),
    )
    .sort(
      (left, right) =>
        new Date(left.createdAt).getTime() - new Date(right.createdAt).getTime(),
    );

  if (points.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center text-sm text-gray-500">
        No test runs match the current filters.
      </div>
    );
  }

  const agentVersions = Array.from(
    new Set(points.map((point) => point.agentVersion)),
  );
  const colorByVersion = new Map(
    agentVersions.map((version, index) => [
      version,
      CHART_PALETTE[index % CHART_PALETTE.length],
    ]),
  );
  const comparingVersions = agentVersions.length > 1;

  const width = 1000;
  const height = 250;
  const padding = 34;
  const usableWidth = width - padding * 2;
  const usableHeight = height - padding * 2;
  const coordinates = points.map((point, index) => ({
    ...point,
    color: colorByVersion.get(point.agentVersion) ?? CHART_PALETTE[0],
    x:
      points.length === 1
        ? width / 2
        : padding + (index / (points.length - 1)) * usableWidth,
    y: padding + (1 - point.avgScore) * usableHeight,
  }));
  // One polyline per agent version, drawn over the shared time axis above —
  // this is what actually makes selecting several models in the filter read
  // as a comparison instead of one merged, uncolored line.
  const linesByVersion = agentVersions.map((version) => ({
    version,
    color: colorByVersion.get(version) ?? CHART_PALETTE[0],
    points: coordinates
      .filter((point) => point.agentVersion === version)
      .map((point) => `${point.x},${point.y}`)
      .join(" "),
  }));

  return (
    <div className="space-y-2">
      {comparingVersions ? (
        <div className="flex flex-wrap gap-x-4 gap-y-1 px-1">
          {agentVersions.map((version) => (
            <div key={version} className="flex items-center gap-1.5 text-xs text-gray-600">
              <span
                className="h-2.5 w-2.5 rounded-full"
                style={{ backgroundColor: colorByVersion.get(version) }}
              />
              {version}
            </div>
          ))}
        </div>
      ) : null}
      <div className="h-64 w-full overflow-hidden">
        <svg
          viewBox={`0 0 ${width} ${height}`}
          className="h-full w-full"
          role="img"
          aria-label="Average test run score over time"
        >
          {[0, 0.25, 0.5, 0.75, 1].map((value) => {
            const y = padding + (1 - value) * usableHeight;
            return (
              <g key={value}>
                <line
                  x1={padding}
                  x2={width - padding}
                  y1={y}
                  y2={y}
                  stroke="#e5e7eb"
                  strokeWidth="1"
                />
                <text x="3" y={y + 4} fill="#9ca3af" fontSize="11">
                  {Math.round(value * 100)}
                </text>
              </g>
            );
          })}
          {linesByVersion.map(({ version, color, points: linePoints }) => (
            <polyline
              key={version}
              points={linePoints}
              fill="none"
              stroke={color}
              strokeWidth="3"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          ))}
          {coordinates.map((point) => (
            <g key={point.runId}>
              <circle
                cx={point.x}
                cy={point.y}
                r="6"
                fill="white"
                stroke={point.color}
                strokeWidth="3"
              >
                <title>
                  {`${point.identifier} · ${point.agentVersion} · ${Math.round(point.avgScore * 100)}%`}
                </title>
              </circle>
            </g>
          ))}
        </svg>
      </div>
    </div>
  );
}

export function TestRunsOverview({
  projectId,
  initialData,
}: TestRunsOverviewProps) {
  const [data, setData] = useState(initialData);
  const [typeFilter, setTypeFilter] = useState<RunTypeFilter>("all");
  const [datePreset, setDatePreset] = useState<DatePreset>("all");
  const [search, setSearch] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [expandedSeries, setExpandedSeries] = useState<Set<string>>(new Set());
  const [breakdownMode, setBreakdownMode] =
    useState<BreakdownMode>("heatmap");
  const [scoreMode, setScoreMode] = useState<"score" | "pass-rate">("score");
  const [benchmarkDetailOpen, setBenchmarkDetailOpen] = useState(false);
  const [openRunDetail, setOpenRunDetail] = useState<
    { type: "single-turn" | "multi-turn"; runId: string } | null
  >(null);
  const [agentVersionFilter, setAgentVersionFilter] = useState<Set<string>>(
    new Set(),
  );

  useEffect(() => {
    const unsubscribe = subscribeDashboardStream({
      projectId,
      onEvent: (event) => {
        if (event.type !== "eval.run.completed") return;
        void fetchProjectTestRuns(projectId)
          .then(setData)
          .catch(() => undefined);
      },
    });
    return unsubscribe;
  }, [projectId]);

  const typeAndDateFilteredSeries = useMemo(() => {
    const normalizedSearch = search.trim().toLowerCase();
    return data.series
      .filter((series) => seriesMatchesType(series, typeFilter))
      .map((series) => ({
        ...series,
        visibleVersions: series.versions.filter((version) =>
          versionMatchesDate(version, datePreset),
        ),
      }))
      .filter((series) => series.visibleVersions.length > 0)
      .filter(
        (series) =>
          !normalizedSearch ||
          series.identifier.toLowerCase().includes(normalizedSearch) ||
          series.datasetName.toLowerCase().includes(normalizedSearch) ||
          series.visibleVersions.some((version) =>
            version.agentVersion.toLowerCase().includes(normalizedSearch),
          ),
      );
  }, [datePreset, data.series, search, typeFilter]);

  // Every agentVersion currently in view (e.g. the model slug tag from a
  // cross-model eval sweep) — the pool the "Agent version" filter picks from,
  // so switching type/date/search never leaves the filter offering stale options.
  const agentVersionOptions = useMemo(() => {
    const values = new Set<string>();
    for (const series of typeAndDateFilteredSeries) {
      for (const version of series.visibleVersions) {
        values.add(version.agentVersion);
      }
    }
    return Array.from(values).sort();
  }, [typeAndDateFilteredSeries]);

  // Narrows to only the selected agent versions/models — a series with none of
  // its versions selected drops out entirely, same as the other filters, so the
  // chart and metrics breakdown below only ever reflect what's actually chosen.
  const filteredSeries = useMemo(() => {
    if (agentVersionFilter.size === 0) return typeAndDateFilteredSeries;
    return typeAndDateFilteredSeries
      .map((series) => ({
        ...series,
        visibleVersions: series.visibleVersions.filter((version) =>
          agentVersionFilter.has(version.agentVersion),
        ),
      }))
      .filter((series) => series.visibleVersions.length > 0);
  }, [typeAndDateFilteredSeries, agentVersionFilter]);

  const visibleRunCount = filteredSeries.reduce(
    (sum, series) => sum + series.visibleVersions.length,
    0,
  );
  const benchmarkSeries = filteredSeries.filter(
    (series) => series.sourceType === "benchmark",
  );
  const benchmarkRunCount = benchmarkSeries.reduce(
    (sum, series) => sum + series.visibleVersions.length,
    0,
  );
  const latestBenchmarkRun = benchmarkSeries
    .flatMap((series) => series.visibleVersions)
    .sort(
      (left, right) =>
        new Date(right.createdAt).getTime() -
        new Date(left.createdAt).getTime(),
    )[0];
  const metricRows = useMemo(() => {
    const stats = new Map<string, { total: number; count: number }>();
    for (const series of filteredSeries) {
      for (const version of series.visibleVersions) {
        const values =
          scoreMode === "pass-rate"
            ? { "pass rate": version.passRate }
            : version.metricScores;
        for (const [metric, value] of Object.entries(values)) {
          const current = stats.get(metric) ?? { total: 0, count: 0 };
          current.total += value;
          current.count += 1;
          stats.set(metric, current);
        }
      }
    }
    return Array.from(stats.entries())
      .map(([metric, value]) => ({
        metric,
        score: value.count > 0 ? value.total / value.count : 0,
      }))
      .sort((left, right) => right.score - left.score)
      .slice(0, 10);
  }, [filteredSeries, scoreMode]);

  function toggleSeries(id: string) {
    setExpandedSeries((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  return (
    <div className="space-y-5">
      {!benchmarkDetailOpen && !openRunDetail ? (
      <header>
        <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <Sparkles className="h-5 w-5 text-blue-600" />
              <h1 className="text-2xl font-semibold tracking-tight text-gray-950">
                Test Runs
              </h1>
            </div>
            <p className="mt-2 max-w-2xl text-sm text-gray-600">
              Track benchmark, single-turn, and multi-turn evaluation results.
              Repeated evaluations are grouped as versions of the same test.
            </p>
            {typeFilter === "benchmark" ? (
              !benchmarkDetailOpen &&
              benchmarkSeries.length > 0 ? (
                <div className="mt-4 flex flex-wrap gap-2 text-xs text-gray-600">
                  <Badge>{benchmarkSeries.length} benchmarks</Badge>
                  <Badge>{benchmarkRunCount} total runs</Badge>
                  <Badge>
                    Last run{" "}
                    {latestBenchmarkRun
                      ? formatRelativeTime(latestBenchmarkRun.createdAt)
                      : "—"}
                  </Badge>
                </div>
              ) : null
            ) : (
              <div className="mt-4 flex flex-wrap gap-2 text-xs text-gray-600">
                <Badge>{data.summary.seriesCount} tests</Badge>
                <Badge>{data.summary.runCount} versions</Badge>
                <Badge>{data.summary.benchmarkCount} benchmarks</Badge>
              </div>
            )}
          </div>
          {typeFilter !== "benchmark" ? (
            <Button asChild>
              <Link href={`/dashboard/pipelines?projectId=${encodeURIComponent(projectId)}`}>
                <Play className="mr-2 h-4 w-4" />
                Evaluate
              </Link>
            </Button>
          ) : null}
        </div>

        <div className="mt-6 flex flex-wrap gap-2">
          {datePresets.map((preset) => (
            <button
              key={preset.value}
              type="button"
              onClick={() => setDatePreset(preset.value)}
              className={cn(
                "inline-flex h-9 items-center rounded-md border px-3 text-sm transition-colors",
                datePreset === preset.value
                  ? "border-gray-900 bg-gray-900 text-white"
                  : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50",
              )}
            >
              {preset.value === "all" ? (
                <CalendarDays className="mr-2 h-4 w-4" />
              ) : null}
              {preset.value === "all" && typeFilter === "benchmark"
                ? "All versions"
                : preset.label}
            </button>
          ))}
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-1 border-b border-gray-200">
          {(
            [
              ["all", Grid3X3, "All"],
              ["single-turn", LineChart, "Single-turn"],
              ["multi-turn", MessageSquareText, "Multi-turn"],
              ["benchmark", FlaskConical, "Benchmarks"],
            ] as const
          ).map(([value, Icon, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setTypeFilter(value)}
              className={cn(
                "-mb-px inline-flex items-center gap-2 border-b-2 px-4 py-3 text-sm font-medium",
                typeFilter === value
                  ? "border-blue-600 text-blue-700"
                  : "border-transparent text-gray-500 hover:text-gray-900",
              )}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
      </header>
      ) : null}

      {typeFilter === "benchmark" ? (
        <BenchmarkRunsView
          projectId={projectId}
          series={benchmarkSeries}
          onDetailChange={setBenchmarkDetailOpen}
        />
      ) : openRunDetail ? (
        openRunDetail.type === "multi-turn" ? (
          <MultiTurnRunDetail
            runId={openRunDetail.runId}
            onBack={() => setOpenRunDetail(null)}
          />
        ) : (
          <SingleTurnRunDetail
            runId={openRunDetail.runId}
            onBack={() => setOpenRunDetail(null)}
          />
        )
      ) : (
        <>
          <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
        <button
          type="button"
          onClick={() => setFiltersOpen((value) => !value)}
          className="flex w-full items-center justify-between px-5 py-4 text-left"
        >
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-gray-900">
            <Filter className="h-4 w-4" />
            Select filters
          </span>
          <ChevronDown
            className={cn(
              "h-4 w-4 text-gray-500 transition-transform",
              filtersOpen && "rotate-180",
            )}
          />
        </button>
        {filtersOpen ? (
          <div className="space-y-4 border-t border-gray-200 px-5 py-4">
            <div className="relative max-w-lg">
              <Search className="absolute left-3 top-2.5 h-4 w-4 text-gray-400" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Filter by identifier, dataset, or agent version"
                className="pl-9"
              />
            </div>
            {agentVersionOptions.length > 1 ? (
              <div>
                <p className="mb-2 text-xs font-medium text-gray-600">
                  Agent version / model — select two or more to compare them in
                  the chart and metrics below
                </p>
                <div className="flex flex-wrap gap-2">
                  {agentVersionOptions.map((version) => {
                    const selected = agentVersionFilter.has(version);
                    return (
                      <button
                        key={version}
                        type="button"
                        onClick={() =>
                          setAgentVersionFilter((current) => {
                            const next = new Set(current);
                            if (next.has(version)) next.delete(version);
                            else next.add(version);
                            return next;
                          })
                        }
                        className={cn(
                          "inline-flex h-8 items-center rounded-full border px-3 text-xs font-medium transition-colors",
                          selected
                            ? "border-gray-900 bg-gray-900 text-white"
                            : "border-gray-200 bg-white text-gray-600 hover:bg-gray-50",
                        )}
                      >
                        {version}
                      </button>
                    );
                  })}
                </div>
                {agentVersionFilter.size > 0 ? (
                  <button
                    type="button"
                    onClick={() => setAgentVersionFilter(new Set())}
                    className="mt-2 text-xs font-medium text-blue-600 hover:underline"
                  >
                    Clear agent version filter
                  </button>
                ) : null}
              </div>
            ) : null}
          </div>
        ) : null}
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="border-b border-gray-200 px-5 py-4">
          <h2 className="text-base font-semibold text-gray-950">
            Test Run Performance
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            Average metric score across {visibleRunCount} visible test run
            versions.
          </p>
        </div>
        <div className="px-4 py-3">
          <PerformanceChart series={filteredSeries} />
        </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-950">
              Metrics breakdown
            </h2>
            <p className="mt-1 text-sm text-gray-500">
              Aggregate scores across the runs in the current range.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {(
              [
                ["heatmap", Grid3X3, "Heatmap"],
                ["bar", BarChart3, "Bar"],
                ["line", LineChart, "Line"],
              ] as const
            ).map(([value, Icon, label]) => (
              <button
                key={value}
                type="button"
                onClick={() => setBreakdownMode(value)}
                className={cn(
                  "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium",
                  breakdownMode === value
                    ? "border-gray-900 bg-gray-900 text-white"
                    : "border-gray-200 text-gray-600",
                )}
              >
                <Icon className="h-3.5 w-3.5" />
                {label}
              </button>
            ))}
            <button
              type="button"
              onClick={() =>
                setScoreMode((value) =>
                  value === "score" ? "pass-rate" : "score",
                )
              }
              className="inline-flex h-8 items-center gap-1.5 rounded-md border border-gray-200 px-2.5 text-xs font-medium text-gray-600"
            >
              <GitCompareArrows className="h-3.5 w-3.5" />
              {scoreMode === "score" ? "Avg score" : "Pass rate"}
            </button>
          </div>
        </div>
        <div className="grid min-h-48 gap-3 p-5 sm:grid-cols-2 lg:grid-cols-5">
          {metricRows.length === 0 ? (
            <div className="col-span-full flex min-h-36 items-center justify-center text-sm text-gray-500">
              No metric data to break down.
            </div>
          ) : (
            metricRows.map((row) => (
              <article
                key={row.metric}
                className={cn(
                  "rounded-lg border border-gray-200 p-3",
                  breakdownMode === "heatmap" &&
                    row.score >= 0.8 &&
                    "border-emerald-200 bg-emerald-50",
                  breakdownMode === "heatmap" &&
                    row.score < 0.8 &&
                    row.score >= 0.6 &&
                    "border-amber-200 bg-amber-50",
                  breakdownMode === "heatmap" &&
                    row.score < 0.6 &&
                    "border-rose-200 bg-rose-50",
                )}
              >
                <p className="truncate text-xs font-medium text-gray-600">
                  {row.metric.replaceAll("_", " ")}
                </p>
                <p className="mt-2 text-xl font-semibold text-gray-950">
                  {formatPercent(row.score)}
                </p>
                {breakdownMode !== "heatmap" ? (
                  <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={cn("h-full rounded-full", scoreColor(row.score))}
                      style={{ width: `${Math.max(2, row.score * 100)}%` }}
                    />
                  </div>
                ) : null}
              </article>
            ))
          )}
        </div>
          </section>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-gray-200 px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-gray-950">Test runs</h2>
            <p className="mt-1 text-sm text-gray-500">
              {filteredSeries.length} grouped tests, {visibleRunCount} versions
            </p>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead className="border-b border-gray-200 bg-gray-50/70 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3">Identifier</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Dataset</th>
                <th className="px-4 py-3">Latest</th>
                <th className="px-4 py-3">Avg score</th>
                <th className="px-4 py-3">Pass rate</th>
                <th className="px-4 py-3">Time</th>
              </tr>
            </thead>
            <tbody>
              {filteredSeries.map((series) => {
                const visibleLatest = series.visibleVersions[0]!;
                const expanded = expandedSeries.has(series.id);
                return (
                  <FragmentRows
                    key={series.id}
                    series={series}
                    latest={visibleLatest}
                    expanded={expanded}
                    onToggle={() => toggleSeries(series.id)}
                    onOpenRun={(runId) =>
                      setOpenRunDetail({
                        type: series.turnType === "multi-turn" ? "multi-turn" : "single-turn",
                        runId,
                      })
                    }
                  />
                );
              })}
              {filteredSeries.length === 0 ? (
                <tr>
                  <td
                    colSpan={8}
                    className="h-44 text-center text-sm text-gray-500"
                  >
                    No test runs found.
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
          </section>
        </>
      )}
    </div>
  );
}

function FragmentRows({
  series,
  latest,
  expanded,
  onToggle,
  onOpenRun,
}: {
  series: TestRunSeries & { visibleVersions: TestRunVersion[] };
  latest: TestRunVersion;
  expanded: boolean;
  onToggle: () => void;
  onOpenRun: (runId: string) => void;
}) {
  return (
    <>
      <tr className="border-b border-gray-200 hover:bg-gray-50">
        <td className="px-4 py-4">
          <button
            type="button"
            onClick={onToggle}
            className="rounded p-1 text-gray-500 hover:bg-gray-100"
            aria-label={expanded ? "Collapse versions" : "Expand versions"}
          >
            {expanded ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronRight className="h-4 w-4" />
            )}
          </button>
        </td>
        <td className="px-4 py-4">
          <p className="font-medium text-gray-950">{series.identifier}</p>
          <p className="mt-1 text-xs text-gray-500">
            {series.visibleVersions.length} version
            {series.visibleVersions.length === 1 ? "" : "s"} in range
          </p>
        </td>
        <td className="px-4 py-4">
          <Badge>{runTypeLabel(series)}</Badge>
        </td>
        <td className="max-w-56 truncate px-4 py-4 text-gray-600">
          {series.datasetName}
        </td>
        <td className="px-4 py-4">
          <span className="font-medium text-gray-900">v{latest.version}</span>
          <span className="ml-2 text-xs text-gray-500">
            {latest.agentVersion}
          </span>
        </td>
        <td className="px-4 py-4 font-medium text-gray-900">
          {formatPercent(latest.avgScore)}
        </td>
        <td className="px-4 py-4">
          <span
            className={cn(
              "rounded-full px-2 py-1 text-xs font-medium",
              latest.passRate >= 0.8
                ? "bg-emerald-50 text-emerald-700"
                : latest.passRate >= 0.6
                  ? "bg-amber-50 text-amber-700"
                  : "bg-rose-50 text-rose-700",
            )}
          >
            {formatPercent(latest.passRate)}
          </span>
        </td>
        <td className="px-4 py-4 text-gray-500">
          {formatDate(latest.createdAt)}
        </td>
      </tr>
      {expanded
        ? series.visibleVersions.map((version) => (
            <tr
              key={version.runId}
              onClick={() => onOpenRun(version.runId)}
              className="cursor-pointer border-b border-gray-100 bg-slate-50/60 hover:bg-slate-100"
              title="View input, output, and per-metric scores for this run"
            >
              <td />
              <td className="px-4 py-3 text-xs text-gray-500">
                Run {version.runId.slice(0, 8)}
              </td>
              <td className="px-4 py-3 text-xs capitalize text-gray-600">
                {version.origin}
              </td>
              <td className="px-4 py-3 text-xs text-gray-500">
                {version.totalCases} cases
              </td>
              <td className="px-4 py-3 font-medium text-gray-900">
                v{version.version}
                <span className="ml-2 text-xs font-normal text-gray-500">
                  {version.agentVersion}
                </span>
              </td>
              <td className="px-4 py-3 text-gray-700">
                {formatPercent(version.avgScore)}
              </td>
              <td className="px-4 py-3 text-gray-700">
                {version.passedCases}/{version.totalCases} passed
              </td>
              <td className="px-4 py-3 text-xs text-gray-500">
                {formatDate(version.createdAt)}
              </td>
            </tr>
          ))
        : null}
    </>
  );
}
