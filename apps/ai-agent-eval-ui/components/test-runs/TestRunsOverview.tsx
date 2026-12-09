"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  BarChart3,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  DatabaseZap,
  Filter,
  FlaskConical,
  GitCompareArrows,
  Grid3X3,
  LineChart,
  Loader2,
  MessageSquareText,
  Play,
  Search,
  Sparkles,
  Table2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { fetchProjectTestRuns } from "@/lib/api/evaluation";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import { cn } from "@/lib/utils";
import type {
  TestRunSeries,
  TestRunsResponse,
  TestRunVersion,
} from "@/types/evaluation-run-series";
import {
  dateRange,
  formatDate,
  formatPercent,
  runTypeLabel,
  scoreColor,
  scoreTextColor,
  type DatePreset,
} from "@/components/test-runs/test-runs-format";

function TabLoadingFallback() {
  return (
    <div className="flex min-h-[280px] items-center justify-center">
      <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
    </div>
  );
}

// Only one of these renders at a time (gated by typeFilter/openRunDetail
// below), so loading them lazily keeps their bundles (recharts, syntax
// highlighting, etc.) out of the initial Test Runs page load.
const BenchmarkRunsView = dynamic(
  () =>
    import("@/components/test-runs/BenchmarkRunsView").then(
      (mod) => mod.BenchmarkRunsView,
    ),
  { ssr: false, loading: TabLoadingFallback },
);
const SingleTurnRunDetail = dynamic(
  () =>
    import("@/components/test-runs/run-detail/SingleTurnRunDetail").then(
      (mod) => mod.SingleTurnRunDetail,
    ),
  { ssr: false, loading: TabLoadingFallback },
);
const MultiTurnRunDetail = dynamic(
  () =>
    import("@/components/test-runs/run-detail/MultiTurnRunDetail").then(
      (mod) => mod.MultiTurnRunDetail,
    ),
  { ssr: false, loading: TabLoadingFallback },
);
// recharts-heavy; only needed outside the Benchmarks tab, so keep it out of
// that tab's bundle.
const AddCasesToDatasetDialog = dynamic(
  () =>
    import("@/components/test-runs/AddCasesToDatasetDialog").then(
      (mod) => mod.AddCasesToDatasetDialog,
    ),
  { ssr: false },
);
const PerformanceOverview = dynamic(
  () =>
    import("@/components/test-runs/PerformanceOverview").then(
      (mod) => mod.PerformanceOverview,
    ),
  { ssr: false, loading: TabLoadingFallback },
);

type TestRunsOverviewProps = {
  projectId: string;
  initialData: TestRunsResponse;
};

type RunTypeFilter = "all" | "single-turn" | "multi-turn" | "benchmark";
type BreakdownMode = "heatmap" | "bar" | "table";

function displayModel(version: TestRunVersion) {
  return version.model?.trim() || version.agentVersion?.trim() || "—";
}

const datePresets: Array<{ value: DatePreset; label: string }> = [
  { value: "all", label: "All time" },
  { value: "today", label: "Today" },
  { value: "yesterday", label: "Yesterday" },
  { value: "7d", label: "7D" },
  { value: "30d", label: "30D" },
  { value: "3m", label: "3M" },
  { value: "12m", label: "12M" },
];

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
  const [selection, setSelection] = useState<{
    runIds: Set<string>;
    dialogOpen: boolean;
    notice: string | null;
  }>({ runIds: new Set(), dialogOpen: false, notice: null });

  // Mirrors typeFilter into a ref (assigned during render, no extra effect)
  // so the SSE handler below always scopes its refetch to whichever tab is
  // currently active without needing to resubscribe the stream on every tab
  // switch.
  const typeFilterRef = useRef(typeFilter);
  typeFilterRef.current = typeFilter;

  useEffect(() => {
    const unsubscribe = subscribeDashboardStream({
      projectId,
      onEvent: (event) => {
        if (event.type !== "eval.run.completed") return;
        const activeType = typeFilterRef.current;
        void fetchProjectTestRuns(projectId, { type: activeType })
          .then((response) => {
            setData((current) => ({
              ...response,
              // The backend always returns a project-wide accurate `summary`
              // regardless of `type`, but `series` is narrowed to the active
              // tab — merge it back into the other tabs' already-loaded
              // series instead of dropping them.
              series:
                activeType === "all"
                  ? response.series
                  : [
                      ...current.series.filter(
                        (series) => !seriesMatchesType(series, activeType),
                      ),
                      ...response.series,
                    ],
            }));
          })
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
          series.visibleVersions.some(
            (version) =>
              version.agentVersion.toLowerCase().includes(normalizedSearch) ||
              (version.model ?? "").toLowerCase().includes(normalizedSearch),
          ),
      );
  }, [datePreset, data.series, search, typeFilter]);

  const agentVersionOptions = useMemo(() => {
    const values = new Set<string>();
    for (const series of typeAndDateFilteredSeries) {
      for (const version of series.visibleVersions) {
        const model = displayModel(version);
        if (model !== "—") values.add(model);
      }
    }
    return Array.from(values).sort();
  }, [typeAndDateFilteredSeries]);

  const filteredSeries = useMemo(() => {
    if (agentVersionFilter.size === 0) return typeAndDateFilteredSeries;
    return typeAndDateFilteredSeries
      .map((series) => ({
        ...series,
        visibleVersions: series.visibleVersions.filter((version) =>
          agentVersionFilter.has(displayModel(version)),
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
              <Link href={`/dashboard/projects/${encodeURIComponent(projectId)}/pipelines`}>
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
          onRunDeleted={(runId) => {
            setData((current) => {
              const nextSeries = current.series
                .map((series) => {
                  const versions = series.versions
                    .filter((version) => version.runId !== runId)
                    .map((version, index, all) => ({
                      ...version,
                      version: all.length - index,
                    }));
                  if (versions.length === 0) return null;
                  return {
                    ...series,
                    versions,
                    versionCount: versions.length,
                    latest: versions[0]!,
                    latestVersion: versions[0]!.version,
                  };
                })
                .filter((series): series is TestRunSeries => series !== null);
              return {
                ...current,
                series: nextSeries,
                summary: {
                  ...current.summary,
                  seriesCount: nextSeries.length,
                  runCount: nextSeries.reduce(
                    (count, series) => count + series.versions.length,
                    0,
                  ),
                  benchmarkCount: nextSeries.filter(
                    (series) => series.sourceType === "benchmark",
                  ).length,
                },
              };
            });
          }}
        />
      ) : openRunDetail ? (
        openRunDetail.type === "multi-turn" ? (
          <MultiTurnRunDetail
            runId={openRunDetail.runId}
            onBack={() => setOpenRunDetail(null)}
          />
        ) : (
          <SingleTurnRunDetail
            projectId={projectId}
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
                placeholder="Filter by identifier, dataset, or model"
                className="pl-9"
              />
            </div>
            {agentVersionOptions.length > 1 ? (
              <div>
                <p className="mb-2 text-xs font-medium text-gray-600">
                  Model — select two or more to compare them in the chart and
                  metrics below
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

          <section className="space-y-3">
            <div>
              <h2 className="text-base font-semibold text-gray-950">
                Test Run Performance
              </h2>
              <p className="mt-1 text-sm text-gray-500">
                Overview across {visibleRunCount} visible test run versions.
              </p>
            </div>
            <PerformanceOverview series={filteredSeries} datePreset={datePreset} />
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
                ["table", Table2, "Table"],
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
        <div
          className={cn(
            "grid min-h-48 gap-3 p-5",
            breakdownMode === "table"
              ? "grid-cols-1"
              : "sm:grid-cols-2 lg:grid-cols-5",
          )}
        >
          {metricRows.length === 0 ? (
            <div className="col-span-full flex min-h-36 items-center justify-center text-sm text-gray-500">
              No metric data to break down.
            </div>
          ) : breakdownMode === "table" ? (
            <div className="overflow-hidden rounded-lg border border-gray-200">
              <table className="w-full text-sm">
                <thead className="border-b border-gray-200 bg-gray-50 text-left text-xs uppercase tracking-wide text-gray-500">
                  <tr>
                    <th className="px-4 py-2.5">Metric</th>
                    <th className="px-4 py-2.5">
                      {scoreMode === "score" ? "Avg score" : "Pass rate"}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {metricRows.map((row) => (
                    <tr key={row.metric} className="border-b border-gray-100">
                      <td className="px-4 py-2.5 text-gray-700">
                        {row.metric.replaceAll("_", " ")}
                      </td>
                      <td className={cn("px-4 py-2.5 font-medium", scoreTextColor(row.score))}>
                        {formatPercent(row.score)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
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
          <Button
            variant="outline"
            size="sm"
            disabled={selection.runIds.size === 0}
            onClick={() =>
              setSelection((current) => ({ ...current, dialogOpen: true }))
            }
            data-test="add-selected-runs-to-dataset"
          >
            <DatabaseZap className="mr-1.5 h-3.5 w-3.5" />
            Add to dataset
            {selection.runIds.size > 0 ? ` (${selection.runIds.size})` : ""}
          </Button>
        </div>
        {selection.notice ? (
          <p
            className="border-b border-gray-200 bg-emerald-50 px-5 py-2 text-sm text-emerald-700"
            data-test="add-to-dataset-notice"
          >
            {selection.notice}
          </p>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-sm">
            <thead className="border-b border-gray-200 bg-gray-50/70 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-10 px-4 py-3" title="Select runs to add to a dataset" />
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3">Identifier</th>
                <th className="px-4 py-3">Type</th>
                <th className="px-4 py-3">Dataset</th>
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Model</th>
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
                    selectedRunIds={selection.runIds}
                    onToggleRun={(runId) =>
                      setSelection((current) => {
                        const runIds = new Set(current.runIds);
                        if (runIds.has(runId)) runIds.delete(runId);
                        else runIds.add(runId);
                        return { ...current, runIds, notice: null };
                      })
                    }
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
                    colSpan={10}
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
      {selection.dialogOpen ? (
        <AddCasesToDatasetDialog
          projectId={projectId}
          targets={Array.from(selection.runIds, (runId) => ({ runId }))}
          summary={`${selection.runIds.size} selected run${selection.runIds.size === 1 ? "" : "s"} (all cases)`}
          onClose={() =>
            setSelection((current) => ({ ...current, dialogOpen: false }))
          }
          onAdded={({ datasetName, count }) =>
            setSelection({
              runIds: new Set(),
              dialogOpen: false,
              notice: `Added ${count} case${count === 1 ? "" : "s"} to dataset "${datasetName}".`,
            })
          }
        />
      ) : null}
    </div>
  );
}

function RunSelectCheckbox({
  series,
  version,
  selectedRunIds,
  onToggleRun,
}: {
  series: TestRunSeries;
  version: TestRunVersion;
  selectedRunIds: Set<string>;
  onToggleRun: (runId: string) => void;
}) {
  const unsupported = series.turnType === "multi-turn";
  return (
    <input
      type="checkbox"
      aria-label={`Select run ${version.runId.slice(0, 8)}`}
      title={
        unsupported
          ? "Multi-turn runs can't be added to a single-turn dataset yet"
          : "Select this run to add its cases to a dataset"
      }
      disabled={unsupported}
      checked={selectedRunIds.has(version.runId)}
      onClick={(event) => event.stopPropagation()}
      onChange={() => onToggleRun(version.runId)}
      data-test="select-run"
    />
  );
}

function FragmentRows({
  series,
  latest,
  expanded,
  selectedRunIds,
  onToggleRun,
  onToggle,
  onOpenRun,
}: {
  series: TestRunSeries & { visibleVersions: TestRunVersion[] };
  latest: TestRunVersion;
  expanded: boolean;
  selectedRunIds: Set<string>;
  onToggleRun: (runId: string) => void;
  onToggle: () => void;
  onOpenRun: (runId: string) => void;
}) {
  return (
    <>
      <tr className="border-b border-gray-200 hover:bg-gray-50">
        <td className="px-4 py-4">
          <RunSelectCheckbox
            series={series}
            version={latest}
            selectedRunIds={selectedRunIds}
            onToggleRun={onToggleRun}
          />
        </td>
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
        </td>
        <td
          className="max-w-[200px] truncate px-4 py-4 font-mono text-xs text-gray-600"
          title={displayModel(latest)}
        >
          {displayModel(latest)}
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
              <td className="px-4 py-3">
                <RunSelectCheckbox
                  series={series}
                  version={version}
                  selectedRunIds={selectedRunIds}
                  onToggleRun={onToggleRun}
                />
              </td>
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
              </td>
              <td
                className="max-w-[200px] truncate px-4 py-3 font-mono text-xs text-gray-600"
                title={displayModel(version)}
              >
                {displayModel(version)}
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
