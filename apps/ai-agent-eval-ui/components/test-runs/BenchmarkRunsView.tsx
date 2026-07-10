"use client";

import { Fragment, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import {
  ArrowLeft,
  BarChart3,
  ChevronDown,
  ChevronRight,
  Filter,
  FlaskConical,
  GitCompareArrows,
  Grid3X3,
  MoreHorizontal,
  Play,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { fetchBenchmarkRunDetail, rerunEvaluationCases } from "@/lib/api/evaluation";
import { cn } from "@/lib/utils";
import type {
  BenchmarkRunDetail,
  TestRunSeries,
  TestRunVersion,
} from "@/types/evaluation-run-series";

type VisibleBenchmarkSeries = TestRunSeries & {
  visibleVersions: TestRunVersion[];
};

type BenchmarkRunsViewProps = {
  projectId: string;
  series: VisibleBenchmarkSeries[];
  onDetailChange?: (open: boolean) => void;
};

type BreakdownMode = "heatmap" | "bar";
type BreakdownDimension = "difficulty" | "domain";
type SortKey = "name" | "score" | "versions" | "date";

const benchmarkPalette = ["#7c3aed", "#0d9488", "#d97706", "#2563eb", "#db2777"];
const difficulties = ["Simple", "Medium", "Hard", "Extra Hard"] as const;

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function metricLabel(value: string) {
  if (value === "pass_rate") return "Pass rate";
  if (value === "avg_score") return "Average score";
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function versionMetricScore(version: TestRunVersion, metric: string) {
  if (metric === "pass_rate") return version.passRate;
  if (metric === "avg_score") return version.avgScore;
  return version.metricScores[metric] ?? null;
}

function versionHasResults(version: TestRunVersion) {
  return version.totalCases > 0 || Object.keys(version.metricScores).length > 0;
}

function latestResultVersion(series: VisibleBenchmarkSeries) {
  return series.visibleVersions.find(versionHasResults) ?? null;
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).format(new Date(value));
}

function relativeTime(value: string) {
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

function recordValue(
  source: Record<string, unknown> | null | undefined,
  keys: string[],
) {
  for (const key of keys) {
    const value = source?.[key];
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return null;
}

function benchmarkName(series: TestRunSeries) {
  const benchmarkId = recordValue(series.benchmark, ["benchmarkId"]);
  const title = recordValue(series.benchmark, ["title"]);
  if (title && !title.toLowerCase().startsWith("benchmark-")) return title;
  if (benchmarkId) {
    const normalized = benchmarkId.toLowerCase();
    if (normalized === "bird") return "BIRD";
    if (normalized === "wikisql") return "WikiSQL";
    return benchmarkId.charAt(0).toUpperCase() + benchmarkId.slice(1);
  }
  return series.identifier;
}

function benchmarkType(series: TestRunSeries) {
  return (
    recordValue(series.benchmark, ["type", "benchmarkType", "taskType"]) ??
    "Benchmark"
  );
}

function connectorName(series: TestRunSeries) {
  const config =
    series.benchmark?.["config"] &&
    typeof series.benchmark["config"] === "object"
      ? (series.benchmark["config"] as Record<string, unknown>)
      : null;
  return (
    recordValue(series.benchmark, ["connectorName", "connector"]) ??
    recordValue(config, ["connectorName", "connector"]) ??
    "Default connector"
  );
}

function domainName(series: TestRunSeries) {
  const filters =
    series.benchmark?.["filters"] &&
    typeof series.benchmark["filters"] === "object"
      ? (series.benchmark["filters"] as Record<string, unknown>)
      : null;
  return (
    recordValue(series.benchmark, ["domain"]) ??
    recordValue(filters, ["domain"]) ??
    "General"
  );
}

function domainLabel(series: TestRunSeries) {
  return (
    recordValue(series.benchmark, ["domainLabel", "domain_label"]) ??
    "database / domain"
  );
}

function difficultyScore(version: TestRunVersion, difficulty: string) {
  const normalized = difficulty.toLowerCase().replaceAll(" ", "_");
  const candidates = [
    normalized,
    `difficulty_${normalized}`,
    `${normalized}_pass_rate`,
  ];
  for (const key of candidates) {
    const value = version.metricScores[key];
    if (typeof value === "number") return value;
  }
  return version.passRate;
}

function scoreTone(score: number) {
  if (score >= 0.8) return "bg-emerald-100 text-emerald-800";
  if (score >= 0.5) return "bg-amber-100 text-amber-800";
  return "bg-rose-100 text-rose-800";
}

function scoreTextTone(score: number) {
  if (score >= 0.8) return "text-emerald-700";
  if (score >= 0.5) return "text-amber-700";
  return "text-rose-700";
}

function heatColor(score: number) {
  if (score >= 0.8) return "bg-emerald-500 text-white";
  if (score >= 0.5) return "bg-amber-400 text-gray-950";
  return "bg-rose-500 text-white";
}

function MultiSelectFilter({
  label,
  values,
  selected,
  onChange,
}: {
  label: string;
  values: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  return (
    <details className="relative">
      <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-700">
        {label}
        {selected.size ? (
          <span className="rounded-full bg-violet-100 px-1.5 text-xs text-violet-700">
            {selected.size}
          </span>
        ) : null}
        <ChevronDown className="h-3.5 w-3.5" />
      </summary>
      <div className="absolute left-0 z-30 mt-2 min-w-52 rounded-lg border border-gray-200 bg-white p-2 shadow-xl">
        {values.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-gray-50"
          >
            <input
              type="checkbox"
              checked={selected.has(value)}
              onChange={() => {
                const next = new Set(selected);
                if (next.has(value)) next.delete(value);
                else next.add(value);
                onChange(next);
              }}
              className="accent-violet-600"
            />
            {value}
          </label>
        ))}
      </div>
    </details>
  );
}

function EmptyBenchmarks({ projectId }: { projectId: string }) {
  return (
    <section className="rounded-xl border border-gray-200 bg-white px-6 py-16 text-center shadow-sm">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-violet-50">
        <FlaskConical className="h-8 w-8 text-violet-600" />
      </div>
      <h2 className="mt-5 text-base font-semibold text-gray-950">
        No benchmark runs yet
      </h2>
      <p className="mt-2 text-sm text-gray-500">
        Run your first benchmark to see scores here.
      </p>
      <Button asChild className="mt-5 bg-violet-600 hover:bg-violet-700">
        <Link href={`/dashboard/pipelines?projectId=${encodeURIComponent(projectId)}`}>
          <Play className="mr-2 h-4 w-4" />
          Run benchmark
        </Link>
      </Button>
    </section>
  );
}

function formatLatency(value: number | null) {
  if (value === null) return "—";
  return value >= 1000 ? `${(value / 1000).toFixed(1)}s` : `${Math.round(value)}ms`;
}

type CaseMetric = BenchmarkRunDetail["cases"][number]["metrics"][number];
type ExecutionRowSample = NonNullable<NonNullable<CaseMetric["details"]>["execution"]>;

const EXECUTION_METRIC_PRIORITY = [
  "execution_accuracy",
  "bird_execution_accuracy",
  "bird_final_composite_score",
  "exact_match",
];

function findExecutionSample(metrics: CaseMetric[]): ExecutionRowSample | null {
  for (const name of EXECUTION_METRIC_PRIORITY) {
    const sample = metrics.find((metric) => metric.name === name)?.details?.execution;
    if (sample) return sample;
  }
  return metrics.find((metric) => metric.details?.execution)?.details?.execution ?? null;
}

function formatCellValue(value: unknown): string {
  if (value === null || value === undefined) return "null";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function ExecutionRowsMiniTable({
  label,
  rows,
  totalCount,
}: {
  label: string;
  rows: Array<Record<string, unknown>>;
  totalCount: number;
}) {
  const columns = rows.length > 0 ? Object.keys(rows[0]!) : [];
  return (
    <div className="min-w-0">
      <p className="font-semibold text-gray-200">{label}</p>
      {rows.length === 0 ? (
        <p className="mt-1 text-gray-400">No rows</p>
      ) : (
        <div className="mt-1 max-h-40 overflow-y-auto overflow-x-auto">
          <table className="w-full border-collapse text-left">
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column} className="border-b border-gray-700 py-1 pr-3 font-medium text-gray-400">
                    {column}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index}>
                  {columns.map((column) => (
                    <td key={column} className="border-b border-gray-800 py-1 pr-3 text-gray-100">
                      {formatCellValue(row[column])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {totalCount > rows.length ? (
        <p className="mt-1 text-gray-400">
          +{totalCount - rows.length} more row{totalCount - rows.length === 1 ? "" : "s"}
        </p>
      ) : null}
    </div>
  );
}

function ExecutionResultTooltip({ execution }: { execution: ExecutionRowSample }) {
  return (
    <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 hidden w-[32rem] max-w-[90vw] -translate-x-1/2 rounded-lg bg-gray-950 p-3 text-xs text-white shadow-lg group-hover:block">
      <div className="grid grid-cols-2 gap-4">
        <ExecutionRowsMiniTable
          label={`Ground truth (${execution.goldenRowCount})`}
          rows={execution.goldenRows}
          totalCount={execution.goldenRowCount}
        />
        <ExecutionRowsMiniTable
          label={`Predicted (${execution.predictedRowCount})`}
          rows={execution.predictedRows}
          totalCount={execution.predictedRowCount}
        />
      </div>
      {execution.recomputed ? (
        <p className="mt-2 text-amber-300">
          Recomputed after the run — may not reflect the original run&apos;s data.
        </p>
      ) : null}
    </div>
  );
}

function BreakdownList({
  title,
  rows,
}: {
  title: string;
  rows: BenchmarkRunDetail["difficulty"];
}) {
  return (
    <div>
      <h3 className="mb-3 text-xs font-semibold uppercase tracking-wide text-gray-500">
        {title}
      </h3>
      <div className="space-y-3">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[110px_1fr_64px] items-center gap-3">
            <span className="truncate text-sm font-medium capitalize text-gray-700">
              {row.label.replaceAll("_", " ")}
            </span>
            <div className="h-2 overflow-hidden rounded-full bg-gray-100">
              <div
                className="h-full rounded-full bg-violet-600"
                style={{ width: `${row.passRate * 100}%` }}
              />
            </div>
            <span className="text-right text-xs font-semibold text-gray-700">
              {formatPercent(row.passRate)}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function BenchmarkDetailView({
  series,
  detail,
  metric,
  onBack,
  onRefresh,
  onVersionChange,
}: {
  series: VisibleBenchmarkSeries;
  detail: BenchmarkRunDetail;
  metric: string;
  onBack: () => void;
  onRefresh: () => void;
  onVersionChange: (runId: string) => void;
}) {
  const [caseSearch, setCaseSearch] = useState("");
  const [resultFilter, setResultFilter] = useState<"all" | "pass" | "fail">("all");
  const [difficultyFilter, setDifficultyFilter] = useState("all");
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [moreMetricsOpen, setMoreMetricsOpen] = useState(false);
  const [selectedCaseIds, setSelectedCaseIds] = useState<Set<string>>(new Set());
  const [rerunInFlight, setRerunInFlight] = useState(false);
  const { startOperation, finishOperation, failOperation } = useProgressJobs();
  const cases = detail.cases.filter((item) => {
    if (resultFilter === "pass" && !item.passed) return false;
    if (resultFilter === "fail" && item.passed) return false;
    if (difficultyFilter !== "all" && item.difficulty !== difficultyFilter) return false;
    const query = caseSearch.trim().toLowerCase();
    return (
      !query ||
      item.question.toLowerCase().includes(query) ||
      item.predictedSql.toLowerCase().includes(query) ||
      item.goldenSql.toLowerCase().includes(query)
    );
  });
  const selectedVersion = series.visibleVersions.find(
    (version) => version.runId === detail.run.id,
  );
  const primaryScore = selectedVersion
    ? versionMetricScore(selectedVersion, metric)
    : detail.summary.passRate;
  const latestResultsRunId = latestResultVersion(series)?.runId;
  const secondaryMetrics = detail.metrics.filter(
    (item) => item.name !== metric,
  );
  const shouldPoll =
    rerunInFlight ||
    (selectedVersion !== undefined && !versionHasResults(selectedVersion));

  useEffect(() => {
    if (!shouldPoll) return;
    const id = window.setInterval(onRefresh, 3000);
    return () => window.clearInterval(id);
  }, [onRefresh, shouldPoll]);

  // A rerun-in-progress run is still "completed" from the version selector's
  // point of view (only the specific rerun cases are being refreshed), so
  // there's no run-status signal to key off — stop polling after a few
  // minutes rather than indefinitely if the rerun script hangs.
  useEffect(() => {
    if (!rerunInFlight) return;
    const id = window.setTimeout(() => setRerunInFlight(false), 5 * 60 * 1000);
    return () => window.clearTimeout(id);
  }, [rerunInFlight]);

  useEffect(() => {
    setSelectedCaseIds(new Set());
  }, [detail.run.id]);

  async function handleRerunSelected() {
    const exampleIds = Array.from(selectedCaseIds);
    if (exampleIds.length === 0) return;
    const operationId = startOperation({
      title: `Rerunning ${exampleIds.length} case${exampleIds.length === 1 ? "" : "s"}…`,
      label: benchmarkName(series),
      dedupeKey: `rerun-cases-${detail.run.id}`,
    });
    try {
      await rerunEvaluationCases(detail.run.id, exampleIds);
      setSelectedCaseIds(new Set());
      setRerunInFlight(true);
      onRefresh();
      finishOperation(operationId);
    } catch (error) {
      failOperation(
        operationId,
        error instanceof Error ? error.message : "Rerun failed to start",
      );
    }
  }

  return (
    <div className="space-y-8">
      <section>
        <div className="flex flex-col gap-4 border-b border-gray-200 pb-5 lg:flex-row lg:items-center lg:justify-between">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-2 text-sm font-medium text-violet-700"
          >
            <ArrowLeft className="h-4 w-4" />
            All benchmarks
          </button>
          <p className="text-sm font-medium text-gray-700">
            {benchmarkName(series)} · {benchmarkType(series)}
          </p>
          <div className="flex items-center gap-3">
            <select
              aria-label="Benchmark version"
              value={detail.run.id}
              onChange={(event) => onVersionChange(event.target.value)}
              className="h-9 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-700"
            >
              {series.visibleVersions.map((version) => (
                <option key={version.runId} value={version.runId}>
                  v{version.version} · {formatDate(version.createdAt)}
                  {!versionHasResults(version)
                    ? ` (${version.status})`
                    : version.runId === latestResultsRunId
                      ? " (latest results)"
                      : ""}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-center gap-y-5">
          <div className="min-w-44 pr-8">
            <p
              title="This score uses the metric selected on the benchmark overview."
              className="text-xs font-semibold uppercase tracking-wide text-gray-500"
            >
              {metricLabel(metric)} ⓘ
            </p>
            <p className={cn("mt-1 text-4xl font-semibold", scoreTextTone(primaryScore ?? 0))}>
              {primaryScore === null ? "No score" : formatPercent(primaryScore)}
            </p>
          </div>
          {[
            [`${detail.summary.totalCases} cases`, "text-gray-700"],
            [`${detail.summary.passedCases} passed`, "text-emerald-700"],
            [`${detail.summary.failedCases} failed`, "text-rose-700"],
            [`${formatLatency(detail.summary.avgLatencyMs)} avg`, "text-gray-700"],
          ].map(([value, tone]) => (
            <div key={value} className="border-l border-gray-200 px-8">
              <p className={cn("text-sm font-medium", tone)}>{value}</p>
            </div>
          ))}
        </div>
      </section>

      <section>
        <h2 className="mb-4 text-[13px] font-semibold uppercase tracking-wide text-gray-500">
          Breakdown
        </h2>
        <div className="grid gap-8 lg:grid-cols-2">
          <BreakdownList title="By difficulty" rows={detail.difficulty} />
          <BreakdownList title={`By ${domainLabel(series)}`} rows={detail.domains.slice(0, 8)} />
        </div>
        {secondaryMetrics.length ? (
          <div className="mt-6">
            <button
              type="button"
              onClick={() => setMoreMetricsOpen((open) => !open)}
              className="text-sm font-medium text-violet-700"
            >
              {moreMetricsOpen ? "Hide" : "Show"} {secondaryMetrics.length} more metrics{" "}
              {moreMetricsOpen ? "▴" : "▾"}
            </button>
            {moreMetricsOpen ? (
              <div className="mt-4 grid gap-x-8 gap-y-3 sm:grid-cols-2 lg:grid-cols-3">
                {secondaryMetrics.map((item) => (
                  <div key={item.name} className="flex items-center justify-between border-b border-gray-100 pb-2 text-sm">
                    <span className="text-gray-600">{metricLabel(item.name)}</span>
                    <span className="font-semibold text-gray-900">
                      {formatPercent(item.avgScore)}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      <section>
        <h2 className="mb-4 text-[13px] font-semibold uppercase tracking-wide text-gray-500">
          Test cases
        </h2>
        <div className="flex flex-col gap-3 border-b border-gray-200 pb-4 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <p className="text-sm text-gray-500">{detail.summary.totalCases} total · click a row for full outputs</p>
            {detail.run.rerunnable ? (
              <Button
                variant="outline"
                size="sm"
                disabled={selectedCaseIds.size === 0}
                onClick={() => void handleRerunSelected()}
              >
                <RotateCcw className="mr-1.5 h-3.5 w-3.5" />
                Rerun selected{selectedCaseIds.size > 0 ? ` (${selectedCaseIds.size})` : ""}
              </Button>
            ) : null}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={difficultyFilter}
              onChange={(event) => setDifficultyFilter(event.target.value)}
              className="h-9 rounded-md border border-gray-300 bg-white px-2 text-sm"
            >
              <option value="all">All difficulties</option>
              {Array.from(new Set(detail.cases.map((item) => item.difficulty))).map(
                (difficulty) => (
                  <option key={difficulty} value={difficulty}>{difficulty}</option>
                ),
              )}
            </select>
            <select
              value={resultFilter}
              onChange={(event) =>
                setResultFilter(event.target.value as "all" | "pass" | "fail")
              }
              className="h-9 rounded-md border border-gray-300 bg-white px-2 text-sm"
            >
              <option value="all">All results</option>
              <option value="pass">Passed</option>
              <option value="fail">Failed</option>
            </select>
            <input
              value={caseSearch}
              onChange={(event) => setCaseSearch(event.target.value)}
              placeholder="Search cases…"
              className="h-9 rounded-md border border-gray-300 px-3 text-sm"
            />
          </div>
        </div>
        <div>
          <table className="w-full table-fixed text-[13px]">
            <thead className="text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-8 px-2 py-3">
                  {detail.run.rerunnable ? (
                    <input
                      type="checkbox"
                      checked={cases.length > 0 && cases.every((item) => selectedCaseIds.has(item.exampleId))}
                      onChange={() => {
                        const allSelected =
                          cases.length > 0 && cases.every((item) => selectedCaseIds.has(item.exampleId));
                        setSelectedCaseIds(
                          allSelected ? new Set() : new Set(cases.map((item) => item.exampleId)),
                        );
                      }}
                      aria-label="Select all visible cases"
                      className="h-4 w-4 rounded border-gray-300 accent-[#534AB7]"
                    />
                  ) : null}
                </th>
                <th className="w-12 px-2 py-3">#</th>
                <th className="min-w-[200px] px-3 py-3">Question</th>
                <th className="w-[200px] px-3 py-3">Predicted SQL</th>
                <th className="hidden w-[200px] px-3 py-3 xl:table-cell">Ground truth SQL</th>
                <th className="w-[72px] px-2 py-3">Result</th>
                <th className="w-16 px-2 py-3">Score</th>
                <th className="w-[72px] px-2 py-3">Latency</th>
                <th className="w-10 px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {cases.map((item) => {
                const executionSample = findExecutionSample(item.metrics);
                return (
                <Fragment key={item.id}>
                  <tr
                    onClick={() =>
                      setExpandedCase((current) => current === item.id ? null : item.id)
                    }
                    className="cursor-pointer border-t border-gray-100 transition-colors hover:bg-gray-50"
                  >
                    <td className="px-2 py-3" onClick={(event) => event.stopPropagation()}>
                      {detail.run.rerunnable ? (
                        <input
                          type="checkbox"
                          checked={selectedCaseIds.has(item.exampleId)}
                          onChange={() => {
                            const next = new Set(selectedCaseIds);
                            if (next.has(item.exampleId)) next.delete(item.exampleId);
                            else next.add(item.exampleId);
                            setSelectedCaseIds(next);
                          }}
                          aria-label={`Select case ${item.index}`}
                          className="h-4 w-4 rounded border-gray-300 accent-[#534AB7]"
                        />
                      ) : null}
                    </td>
                    <td className="px-2 py-3 font-mono text-gray-400">
                      {String(item.index).padStart(3, "0")}
                    </td>
                    <td className="px-3 py-3 font-medium text-gray-800">
                      <span className="line-clamp-2">{item.question}</span>
                    </td>
                    <td className="truncate px-3 py-3 font-mono text-xs text-gray-700">{item.predictedSql || "No output"}</td>
                    <td className="hidden truncate px-3 py-3 font-mono text-xs text-gray-700 xl:table-cell">{item.goldenSql || "No ground truth"}</td>
                    <td className="group relative px-2 py-3">
                      <span className={cn("rounded-full px-2 py-1 text-xs font-medium", item.passed ? "bg-emerald-100 text-emerald-800" : "bg-rose-100 text-rose-800")}>
                        {item.passed ? "pass" : "fail"}
                      </span>
                      {executionSample ? <ExecutionResultTooltip execution={executionSample} /> : null}
                    </td>
                    <td className={cn("px-2 py-3 font-semibold", item.passed ? "text-emerald-700" : "text-rose-700")}>
                      {item.score.toFixed(2)}
                    </td>
                    <td className="px-2 py-3 text-gray-500">{formatLatency(item.latencyMs)}</td>
                    <td className="px-2 py-3 text-gray-400">
                      <ChevronRight className={cn("h-4 w-4 transition-transform", expandedCase === item.id && "rotate-90")} />
                    </td>
                  </tr>
                  {expandedCase === item.id ? (
                    <tr className="border-t border-gray-100 bg-gray-50/70">
                      <td colSpan={9} className="p-5">
                        <div className="grid gap-5 lg:grid-cols-2">
                          <div>
                            <p className="text-xs font-semibold uppercase text-gray-500">Question</p>
                            <p className="mt-2 whitespace-pre-wrap text-sm text-gray-700">{item.question}</p>
                            <p className="mt-4 text-xs font-semibold uppercase text-gray-500">Predicted output</p>
                            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs text-gray-700">{item.predictedSql}</pre>
                            <p className="mt-4 text-xs font-semibold uppercase text-gray-500">Ground truth output</p>
                            <pre className="mt-2 overflow-x-auto whitespace-pre-wrap font-mono text-xs text-gray-700">{item.goldenSql}</pre>
                          </div>
                          <div>
                            <p className="text-xs font-semibold uppercase text-gray-500">Metric evidence</p>
                            <div className="mt-2 space-y-2">
                              {item.metrics.map((metric) => (
                                <div key={metric.name} className="border-b border-gray-200 py-2">
                                  <div className="flex items-start justify-between gap-4">
                                    <div>
                                      <p className="text-xs font-medium capitalize">{metric.name.replaceAll("_", " ")}</p>
                                      {metric.detail ? <p className="mt-1 text-xs text-gray-500">{metric.detail}</p> : null}
                                    </div>
                                    <span className={cn("text-xs font-semibold", metric.passed ? "text-emerald-700" : "text-rose-700")}>{metric.score.toFixed(2)}</span>
                                  </div>
                                  {metric.details?.execution ? (
                                    <div className="mt-2 grid grid-cols-2 gap-3 rounded-md bg-gray-950 p-3 text-xs text-white">
                                      <ExecutionRowsMiniTable
                                        label={`Ground truth (${metric.details.execution.goldenRowCount})`}
                                        rows={metric.details.execution.goldenRows}
                                        totalCount={metric.details.execution.goldenRowCount}
                                      />
                                      <ExecutionRowsMiniTable
                                        label={`Predicted (${metric.details.execution.predictedRowCount})`}
                                        rows={metric.details.execution.predictedRows}
                                        totalCount={metric.details.execution.predictedRowCount}
                                      />
                                      {metric.details.execution.recomputed ? (
                                        <p className="col-span-2 text-amber-300">
                                          Recomputed after the run — may not reflect the original run&apos;s data.
                                        </p>
                                      ) : null}
                                    </div>
                                  ) : null}
                                </div>
                              ))}
                            </div>
                          </div>
                        </div>
                      </td>
                    </tr>
                  ) : null}
                </Fragment>
                );
              })}
              {cases.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center">
                    <p className="text-sm text-gray-500">
                      No test cases match the current filters.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setDifficultyFilter("all");
                        setResultFilter("all");
                        setCaseSearch("");
                      }}
                      className="mt-2 text-sm font-medium text-violet-700"
                    >
                      Clear filters
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function ScoreByVersionChart({
  series,
}: {
  series: VisibleBenchmarkSeries[];
}) {
  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(series.map((item) => item.id)),
  );
  const [comparing, setComparing] = useState(false);
  const visible = series.filter((item) => selected.has(item.id));
  const bars = visible.flatMap((item, colorIndex) =>
    [...item.visibleVersions]
      .reverse()
      .map((version, index, versions) => ({
        series: item,
        version,
        color: benchmarkPalette[colorIndex % benchmarkPalette.length]!,
        delta: index === 0 ? null : version.passRate - versions[index - 1]!.passRate,
      })),
  );

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-950">Score by version</h2>
          <p className="mt-1 text-sm text-gray-500">
            Overall pass rate per benchmark run
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <details className="relative">
            <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-md border border-gray-300 px-3 text-sm text-gray-700">
              Benchmarks
              <span className="text-xs text-gray-400">{selected.size}/{series.length}</span>
              <ChevronDown className="h-3.5 w-3.5" />
            </summary>
            <div className="absolute right-0 z-30 mt-2 min-w-56 rounded-lg border border-gray-200 bg-white p-2 shadow-xl">
              {series.map((item, index) => (
                <label key={item.id} className="flex items-center gap-2 rounded px-2 py-2 text-sm hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={selected.has(item.id)}
                    onChange={() => {
                      const next = new Set(selected);
                      if (next.has(item.id)) next.delete(item.id);
                      else next.add(item.id);
                      setSelected(next);
                    }}
                    className="accent-violet-600"
                  />
                  <span
                    className="h-2.5 w-2.5 rounded-sm"
                    style={{ backgroundColor: benchmarkPalette[index % benchmarkPalette.length] }}
                  />
                  {benchmarkName(item)}
                </label>
              ))}
            </div>
          </details>
          <Button variant="outline" size="sm" onClick={() => setComparing(true)}>
            <GitCompareArrows className="mr-2 h-4 w-4" />
            Compare two versions
          </Button>
        </div>
      </div>
      <div className="overflow-x-auto px-5 py-6">
        <div className="relative min-w-[720px] border-b border-l border-gray-200 pl-12 pt-5">
          <div className="pointer-events-none absolute inset-x-0 bottom-0 top-5">
            {[0, 25, 50, 75, 100].map((value) => (
              <div
                key={value}
                className="absolute inset-x-0 border-t border-dashed border-gray-200"
                style={{ bottom: `${value}%` }}
              >
                <span className="absolute -left-11 -top-2 text-[11px] text-gray-400">
                  {value}%
                </span>
              </div>
            ))}
          </div>
          <div className="relative flex h-64 items-end justify-around gap-4 px-4">
            {bars.map(({ series: item, version, color, delta }) => (
              <div key={version.runId} className="group flex h-full min-w-16 flex-1 flex-col justify-end">
                <div className="mb-1 h-5 text-center text-xs font-medium">
                  {delta === null ? null : (
                    <span className={delta >= 0 ? "text-emerald-600" : "text-rose-600"}>
                      {delta >= 0 ? "+" : ""}
                      {(delta * 100).toFixed(1)}%
                    </span>
                  )}
                </div>
                <div className="relative flex h-[calc(100%-44px)] items-end justify-center">
                  <div
                    className="w-10 rounded-t-md transition-opacity group-hover:opacity-80"
                    style={{
                      height: `${Math.max(2, version.passRate * 100)}%`,
                      backgroundColor: color,
                    }}
                  />
                  <div className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden w-56 -translate-x-1/2 rounded-lg bg-gray-950 p-3 text-xs text-white shadow-lg group-hover:block">
                    <p className="font-semibold">{benchmarkName(item)} · v{version.version}</p>
                    <p className="mt-1">{formatPercent(version.passRate)} · {formatDate(version.createdAt)}</p>
                    <p className="mt-1 text-gray-300">{connectorName(item)}</p>
                  </div>
                </div>
                <div className="mt-2 truncate text-center text-xs font-medium text-gray-600">
                  {benchmarkName(item)} v{version.version}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
      {comparing ? (
        <div className="fixed inset-0 z-50 flex justify-end bg-gray-950/20">
          <aside className="h-full w-full max-w-md bg-white p-6 shadow-2xl">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="font-semibold text-gray-950">Compare two versions</h3>
                <p className="mt-1 text-sm text-gray-500">Choose two benchmark runs for a side-by-side view.</p>
              </div>
              <button type="button" onClick={() => setComparing(false)} className="rounded p-2 hover:bg-gray-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="mt-6 grid grid-cols-2 gap-3">
              {bars.slice(-2).map(({ series: item, version }) => (
                <article key={version.runId} className="rounded-xl border border-gray-200 p-4">
                  <p className="text-xs font-medium text-gray-500">{benchmarkName(item)} v{version.version}</p>
                  <p className="mt-3 text-3xl font-semibold text-gray-950">{formatPercent(version.passRate)}</p>
                  <p className="mt-2 text-xs text-gray-500">{version.totalCases} cases</p>
                </article>
              ))}
            </div>
          </aside>
        </div>
      ) : null}
    </section>
  );
}

function ScoreBreakdown({ series }: { series: VisibleBenchmarkSeries[] }) {
  const [mode, setMode] = useState<BreakdownMode>("heatmap");
  const [dimension, setDimension] = useState<BreakdownDimension>("difficulty");
  const versions = series.flatMap((item) =>
    item.visibleVersions.map((version) => ({ item, version })),
  );
  const rows =
    dimension === "difficulty"
      ? [...difficulties]
      : Array.from(new Set(series.map(domainName)));

  return (
    <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
        <div>
          <h2 className="text-base font-semibold text-gray-950">Score breakdown</h2>
          <p className="mt-1 text-sm text-gray-500">
            Pass rate by {dimension} across all runs in range
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <select
            value={dimension}
            onChange={(event) => setDimension(event.target.value as BreakdownDimension)}
            className="h-8 rounded-md border border-gray-300 bg-white px-2.5 text-xs font-medium text-gray-700"
          >
            <option value="difficulty">By difficulty</option>
            <option value="domain">By domain</option>
          </select>
          {([
            ["heatmap", Grid3X3, "Heatmap"],
            ["bar", BarChart3, "Bar"],
          ] as const).map(([value, Icon, label]) => (
            <button
              key={value}
              type="button"
              onClick={() => setMode(value)}
              className={cn(
                "inline-flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-xs font-medium",
                mode === value
                  ? "border-gray-900 bg-gray-900 text-white"
                  : "border-gray-200 text-gray-600",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {label}
            </button>
          ))}
        </div>
      </div>
      {mode === "heatmap" ? (
        <div className="overflow-x-auto p-5">
          <div
            className="grid min-w-[720px] gap-2"
            style={{ gridTemplateColumns: `140px repeat(${versions.length}, minmax(92px, 1fr))` }}
          >
            <div />
            {versions.map(({ item, version }) => (
              <div key={version.runId} className="truncate px-2 pb-1 text-center text-xs font-medium text-gray-500">
                {benchmarkName(item)} v{version.version}
              </div>
            ))}
            {rows.flatMap((row) => [
              <div key={`${row}-label`} className="flex items-center text-sm font-medium text-gray-700">{row}</div>,
              ...versions.map(({ item, version }) => {
                const score =
                  dimension === "difficulty"
                    ? difficultyScore(version, row)
                    : domainName(item) === row
                      ? version.passRate
                      : 0;
                return (
                  <div
                    key={`${row}-${version.runId}`}
                    className={cn("rounded-md px-2 py-3 text-center text-xs font-semibold", heatColor(score))}
                  >
                    {formatPercent(score)}
                  </div>
                );
              }),
            ])}
          </div>
        </div>
      ) : (
        <div className="space-y-5 p-5">
          {rows.map((row) => (
            <div key={row}>
              <p className="mb-2 text-sm font-medium text-gray-700">{row}</p>
              <div className="flex gap-2">
                {series.map((item, index) => {
                  const latest = item.visibleVersions[0]!;
                  const score =
                    dimension === "difficulty"
                      ? difficultyScore(latest, row)
                      : domainName(item) === row
                        ? latest.passRate
                        : 0;
                  return (
                    <div key={item.id} className="flex-1">
                      <div className="h-7 overflow-hidden rounded bg-gray-100">
                        <div
                          className="h-full rounded px-2 text-right text-xs font-medium leading-7 text-white"
                          style={{
                            width: `${Math.max(4, score * 100)}%`,
                            backgroundColor: benchmarkPalette[index % benchmarkPalette.length],
                          }}
                        >
                          {formatPercent(score)}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

export function BenchmarkRunsView({
  projectId,
  series,
  onDetailChange,
}: BenchmarkRunsViewProps) {
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [benchmarkFilter, setBenchmarkFilter] = useState<Set<string>>(new Set());
  const [difficultyFilter, setDifficultyFilter] = useState<Set<string>>(new Set());
  const [domainFilter, setDomainFilter] = useState<Set<string>>(new Set());
  const [connectorFilter, setConnectorFilter] = useState<Set<string>>(new Set());
  const [minimumScore, setMinimumScore] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortAscending, setSortAscending] = useState(false);
  const [selectedSeries, setSelectedSeries] =
    useState<VisibleBenchmarkSeries | null>(null);
  const [detail, setDetail] = useState<BenchmarkRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const metricOptions = useMemo(() => {
    const stored = Array.from(
      new Set(
        series.flatMap((item) =>
          item.visibleVersions.flatMap((version) =>
            Object.keys(version.metricScores),
          ),
        ),
      ),
    ).filter((metric) => !metric.toLowerCase().includes("latency"));
    return ["pass_rate", "avg_score", ...stored];
  }, [series]);
  const [selectedMetric, setSelectedMetric] = useState(() => {
    const preferred = [
      "execution_accuracy",
      "bird_final_composite_score",
      "f1",
      "exact_match",
    ];
    const available = new Set(
      series.flatMap((item) =>
        item.visibleVersions.flatMap((version) =>
          Object.keys(version.metricScores),
        ),
      ),
    );
    return preferred.find((metric) => available.has(metric)) ?? "pass_rate";
  });

  const names = useMemo(() => Array.from(new Set(series.map(benchmarkName))), [series]);
  const domains = useMemo(() => Array.from(new Set(series.map(domainName))), [series]);
  const connectors = useMemo(() => Array.from(new Set(series.map(connectorName))), [series]);
  const hasFilters =
    benchmarkFilter.size + difficultyFilter.size + domainFilter.size + connectorFilter.size > 0 ||
    minimumScore > 0;

  const filtered = useMemo(() => {
    const result = series.filter((item) => {
      const latest = item.visibleVersions[0];
      if (!latest || latest.passRate * 100 < minimumScore) return false;
      if (benchmarkFilter.size && !benchmarkFilter.has(benchmarkName(item))) return false;
      if (domainFilter.size && !domainFilter.has(domainName(item))) return false;
      if (connectorFilter.size && !connectorFilter.has(connectorName(item))) return false;
      if (
        difficultyFilter.size &&
        !Array.from(difficultyFilter).some(
          (difficulty) => difficultyScore(latest, difficulty) > 0,
        )
      ) return false;
      return true;
    });
    return result.sort((left, right) => {
      const leftLatest = left.visibleVersions[0]!;
      const rightLatest = right.visibleVersions[0]!;
      const values: Record<SortKey, [string | number, string | number]> = {
        name: [benchmarkName(left), benchmarkName(right)],
        score: [leftLatest.passRate, rightLatest.passRate],
        versions: [left.visibleVersions.length, right.visibleVersions.length],
        date: [new Date(leftLatest.createdAt).getTime(), new Date(rightLatest.createdAt).getTime()],
      };
      const [a, b] = values[sortKey];
      const comparison =
        typeof a === "number" && typeof b === "number"
          ? a - b
          : String(a).localeCompare(String(b));
      return sortAscending ? comparison : -comparison;
    });
  }, [
    benchmarkFilter,
    connectorFilter,
    difficultyFilter,
    domainFilter,
    minimumScore,
    series,
    sortAscending,
    sortKey,
  ]);

  if (series.length === 0) return <EmptyBenchmarks projectId={projectId} />;

  async function openDetail(
    item: VisibleBenchmarkSeries,
    runId = latestResultVersion(item)?.runId ?? item.visibleVersions[0]?.runId,
  ) {
    if (!runId) return;
    setSelectedSeries(item);
    onDetailChange?.(true);
    setDetailLoading(true);
    setDetailError(null);
    try {
      setDetail(await fetchBenchmarkRunDetail(runId));
    } catch {
      setDetail(null);
      setDetailError("Could not load this benchmark run.");
    } finally {
      setDetailLoading(false);
    }
  }

  async function refreshDetail(runId: string) {
    try {
      setDetail(await fetchBenchmarkRunDetail(runId));
      setDetailError(null);
    } catch {
      // Keep the current detail visible; the next poll or manual refresh can recover.
    }
  }

  if (selectedSeries) {
    if (detailLoading) {
      return (
        <section className="flex min-h-72 items-center justify-center rounded-xl border border-gray-200 bg-white text-sm text-gray-500 shadow-sm">
          Loading benchmark metrics and cases…
        </section>
      );
    }
    if (detailError || !detail) {
      return (
        <section className="rounded-xl border border-gray-200 bg-white p-8 text-center shadow-sm">
          <p className="text-sm text-gray-600">
            {detailError ?? "Benchmark details are unavailable."}
          </p>
          <Button
            variant="outline"
            className="mt-4"
            onClick={() => {
              setSelectedSeries(null);
              onDetailChange?.(false);
            }}
          >
            Back to benchmarks
          </Button>
        </section>
      );
    }
    return (
      <BenchmarkDetailView
        series={selectedSeries}
        detail={detail}
        onBack={() => {
          setSelectedSeries(null);
          setDetail(null);
          onDetailChange?.(false);
        }}
        metric={selectedMetric}
        onRefresh={() => void refreshDetail(detail.run.id)}
        onVersionChange={(runId) => void openDetail(selectedSeries, runId)}
      />
    );
  }

  const landingSeries = [...series].sort(
    (left, right) =>
      new Date(right.visibleVersions[0]?.createdAt ?? 0).getTime() -
      new Date(left.visibleVersions[0]?.createdAt ?? 0).getTime(),
  );
  const lastRun = landingSeries[0]?.visibleVersions[0]?.createdAt;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 border-b border-gray-200 pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold text-gray-950">
            Benchmark overview
          </h2>
          <p className="mt-1 text-sm text-gray-500">
            {series.length} benchmarks
            {lastRun ? ` · last run ${relativeTime(lastRun)}` : ""}
          </p>
          <p className="mt-2 max-w-2xl text-sm text-gray-600">
            Review the latest result for each benchmark, then open one to
            inspect its versions, stored metrics, breakdowns, and test cases.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-gray-600">
            Score metric
            <select
              value={selectedMetric}
              onChange={(event) => setSelectedMetric(event.target.value)}
              className="mt-1 block h-9 min-w-48 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-800"
            >
              {metricOptions.map((metric) => (
                <option key={metric} value={metric}>
                  {metricLabel(metric)}
                </option>
              ))}
            </select>
          </label>
          <Button variant="outline">
            <GitCompareArrows className="mr-2 h-4 w-4" />
            Compare versions
          </Button>
          <Button asChild>
            <Link
              href={`/dashboard/pipelines?projectId=${encodeURIComponent(projectId)}`}
            >
              <Play className="mr-2 h-4 w-4" />
              Run benchmark
            </Link>
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[960px] text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-[11px] uppercase tracking-wide text-gray-500">
              <th className="px-3 py-3 font-medium">Benchmark</th>
              <th className="px-3 py-3 font-medium">Score</th>
              <th className="px-3 py-3 font-medium">Vs previous</th>
              <th className="px-3 py-3 font-medium">Available metrics</th>
              <th className="px-3 py-3 font-medium">Last run</th>
              <th className="px-3 py-3 font-medium">Versions</th>
              <th className="px-3 py-3 font-medium" />
            </tr>
          </thead>
          <tbody>
            {landingSeries.map((item) => {
              const latest = item.visibleVersions[0]!;
              const resultVersions = item.visibleVersions.filter(versionHasResults);
              const scoredVersion = resultVersions[0] ?? null;
              const previous = resultVersions[1];
              const latestScore = scoredVersion
                ? versionMetricScore(scoredVersion, selectedMetric)
                : null;
              const previousScore = previous
                ? versionMetricScore(previous, selectedMetric)
                : null;
              const delta =
                latestScore !== null && previousScore !== null
                  ? latestScore - previousScore
                  : null;
              const availableMetrics = Array.from(
                new Set(
                  item.visibleVersions.flatMap((version) =>
                    Object.keys(version.metricScores),
                  ),
                ),
              )
                .filter((metric) => !metric.toLowerCase().includes("latency"))
                .slice(0, 4);
              const hasCompletedRun =
                scoredVersion !== null && latestScore !== null;
              const latestIsRunning = !versionHasResults(latest);

              return (
                <tr
                  key={item.id}
                  className="border-b border-gray-200 transition-colors hover:bg-gray-50/70"
                >
                  <td className="px-3 py-4">
                    <p className="font-normal text-gray-950">
                      {benchmarkName(item)}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">
                      {hasCompletedRun
                        ? `${scoredVersion!.totalCases.toLocaleString()} cases · ${benchmarkType(item)}`
                        : `No runs yet · ${benchmarkType(item)}`}
                      {latestIsRunning ? ` · v${latest.version} ${latest.status}` : ""}
                    </p>
                  </td>
                  <td
                    className={cn(
                      "px-3 py-4 text-base font-semibold",
                      hasCompletedRun && latestScore !== null
                        ? scoreTextTone(latestScore)
                        : "text-gray-400",
                    )}
                  >
                    {hasCompletedRun && latestScore !== null
                      ? formatPercent(latestScore)
                      : "—"}
                  </td>
                  <td
                    className={cn(
                      "px-3 py-4 text-xs font-medium",
                      delta === null
                        ? "text-gray-400"
                        : delta >= 0
                          ? "text-emerald-600"
                          : "text-rose-600",
                    )}
                  >
                    {delta === null
                      ? "—"
                      : `${delta >= 0 ? "↑ +" : "↓ "}${(delta * 100).toFixed(1)}%`}
                  </td>
                  <td className="max-w-[360px] px-3 py-4">
                    {availableMetrics.length ? (
                      <div className="flex max-h-7 flex-wrap gap-1.5 overflow-hidden">
                        {availableMetrics.map((metricName) => (
                          <Badge
                            key={metricName}
                            className="bg-gray-100 text-gray-700"
                          >
                            {metricLabel(metricName)}
                          </Badge>
                        ))}
                      </div>
                    ) : (
                      <span className="text-gray-400">— &nbsp; No runs yet</span>
                    )}
                  </td>
                  <td className="px-3 py-4 text-gray-600">
                    {relativeTime(latest.createdAt)}
                  </td>
                  <td className="px-3 py-4">
                    <Badge
                      className={cn(
                        "ring-1",
                        latestIsRunning
                          ? "bg-amber-50 text-amber-700 ring-amber-200"
                          : "bg-white text-gray-700 ring-gray-200",
                      )}
                    >
                      v{item.latestVersion}
                      {latestIsRunning ? ` · ${latest.status}` : ""}
                    </Badge>
                  </td>
                  <td className="px-3 py-4 text-right">
                    {hasCompletedRun ? (
                      <button
                        type="button"
                        onClick={() => void openDetail(item)}
                        className="font-medium text-violet-700 hover:text-violet-900"
                      >
                        View →
                      </button>
                    ) : (
                      <Link
                        href={`/dashboard/pipelines?projectId=${encodeURIComponent(projectId)}`}
                        className="font-medium text-violet-700 hover:text-violet-900"
                      >
                        Run benchmark
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );

  /*
   * The richer charts and grouped run table intentionally remain implemented
   * above as detail-page building blocks, but the benchmark entry point stays
   * focused on this general overview.
   */
  const totalVersions = filtered.reduce((sum, item) => sum + item.visibleVersions.length, 0);
  const clearFilters = () => {
    setBenchmarkFilter(new Set());
    setDifficultyFilter(new Set());
    setDomainFilter(new Set());
    setConnectorFilter(new Set());
    setMinimumScore(0);
  };

  return (
    <div className="space-y-5">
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
          <ChevronDown className={cn("h-4 w-4 text-gray-500 transition-transform", filtersOpen && "rotate-180")} />
        </button>
        {filtersOpen ? (
          <div className="flex flex-wrap items-end gap-3 border-t border-gray-200 px-5 py-4">
            <MultiSelectFilter label="Benchmark name" values={names} selected={benchmarkFilter} onChange={setBenchmarkFilter} />
            <MultiSelectFilter label="Difficulty" values={[...difficulties]} selected={difficultyFilter} onChange={setDifficultyFilter} />
            <MultiSelectFilter label="Domain" values={domains} selected={domainFilter} onChange={setDomainFilter} />
            <MultiSelectFilter label="Connector" values={connectors} selected={connectorFilter} onChange={setConnectorFilter} />
            <label className="min-w-52 text-xs font-medium text-gray-600">
              Score range: {minimumScore}–100%
              <input
                type="range"
                min="0"
                max="100"
                value={minimumScore}
                onChange={(event) => setMinimumScore(Number(event.target.value))}
                className="mt-2 block w-full accent-violet-600"
              />
            </label>
            {hasFilters ? (
              <button type="button" onClick={clearFilters} className="h-9 text-sm font-medium text-violet-700 hover:text-violet-900">
                Clear filters
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      <ScoreByVersionChart series={filtered} />
      <ScoreBreakdown series={filtered} />

      <section className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        <div className="flex flex-col gap-3 border-b border-gray-200 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="text-base font-semibold text-gray-950">Benchmark runs</h2>
            <p className="mt-1 text-sm text-gray-500">
              {filtered.length} grouped benchmarks · {totalVersions} total versions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <SlidersHorizontal className="h-4 w-4 text-gray-400" />
            <select
              value={sortKey}
              onChange={(event) => setSortKey(event.target.value as SortKey)}
              className="h-8 rounded-md border border-gray-300 bg-white px-2 text-xs text-gray-700"
            >
              <option value="date">Last run</option>
              <option value="name">Benchmark</option>
              <option value="score">Score</option>
              <option value="versions">Versions</option>
            </select>
            <button
              type="button"
              onClick={() => setSortAscending((value) => !value)}
              className="h-8 rounded-md border border-gray-300 px-2 text-xs text-gray-700"
            >
              {sortAscending ? "Ascending" : "Descending"}
            </button>
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="border-b border-gray-200 bg-gray-50/70 text-left text-xs uppercase tracking-wide text-gray-500">
              <tr>
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Score</th>
                <th className="px-4 py-3">Simple</th>
                <th className="px-4 py-3">Medium</th>
                <th className="px-4 py-3">Hard</th>
                <th className="px-4 py-3">Connector</th>
                <th className="px-4 py-3">Latency</th>
                <th className="px-4 py-3">Cases</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const latest = item.visibleVersions[0]!;
                const previous = item.visibleVersions[1];
                const delta = previous ? latest.passRate - previous.passRate : null;
                const isExpanded = expanded.has(item.id);
                return (
                  <Fragment key={item.id}>
                    <tr className="border-b border-gray-200 bg-gray-50 font-medium">
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => {
                            const next = new Set(expanded);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            setExpanded(next);
                          }}
                          className="rounded p-1 hover:bg-gray-200"
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => void openDetail(item)}
                          className="text-left text-gray-950 hover:text-violet-700"
                        >
                          {benchmarkName(item)}
                        </button>
                        <Badge className="ml-2 bg-violet-100 text-violet-700">Benchmark</Badge>
                      </td>
                      <td className="px-4 py-4 text-gray-950">{formatPercent(latest.passRate)}</td>
                      <td className={cn("px-4 py-4", delta === null ? "text-gray-400" : delta >= 0 ? "text-emerald-600" : "text-rose-600")}>
                        {delta === null ? "—" : `${delta >= 0 ? "+" : ""}${(delta * 100).toFixed(1)}%`}
                      </td>
                      <td className="px-4 py-4 text-gray-600">{item.visibleVersions.length} versions</td>
                      <td className="px-4 py-4 text-gray-500">{relativeTime(latest.createdAt)}</td>
                      <td colSpan={4} />
                      <td className="px-4 py-4">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/dashboard/pipelines?projectId=${encodeURIComponent(projectId)}`}>
                            <Play className="mr-1.5 h-3.5 w-3.5" />
                            Run again
                          </Link>
                        </Button>
                      </td>
                    </tr>
                    {isExpanded
                      ? item.visibleVersions.map((version) => (
                          <tr key={version.runId} className="border-b border-gray-100 text-[13px] font-normal hover:bg-gray-50/70">
                            <td />
                            <td className="py-3 pl-10 pr-4">
                              <span className="rounded-full bg-gray-100 px-2 py-1 font-medium text-gray-700">v{version.version}</span>
                            </td>
                            <td className="px-4 py-3 font-medium text-gray-900">{formatPercent(version.passRate)}</td>
                            {difficulties.slice(0, 3).map((difficulty) => {
                              const score = difficultyScore(version, difficulty);
                              return (
                                <td key={difficulty} className="px-4 py-3">
                                  <span className={cn("rounded-full px-2 py-1 text-xs font-medium", scoreTone(score))}>
                                    {formatPercent(score)}
                                  </span>
                                </td>
                              );
                            })}
                            <td className="px-4 py-3 text-gray-600">{connectorName(item)}</td>
                            <td className="px-4 py-3 text-gray-600">
                              {version.avgLatencyMs === null ? "—" : `${Math.round(version.avgLatencyMs)} ms`}
                            </td>
                            <td className="px-4 py-3 text-gray-600">{version.totalCases}</td>
                            <td className="px-4 py-3 text-gray-500">{formatDate(version.createdAt)}</td>
                            <td className="px-4 py-3">
                              <details className="relative">
                                <summary className="inline-flex cursor-pointer list-none rounded p-1.5 hover:bg-gray-100">
                                  <MoreHorizontal className="h-4 w-4" />
                                </summary>
                                <div className="absolute right-0 z-20 mt-1 w-40 rounded-lg border border-gray-200 bg-white p-1 shadow-xl">
                                  {["View details", "Compare with…", "Export CSV", "Delete"].map((action) => (
                                    <button key={action} type="button" className={cn("block w-full rounded px-3 py-2 text-left text-xs hover:bg-gray-50", action === "Delete" && "text-rose-600")}>
                                      {action}
                                    </button>
                                  ))}
                                </div>
                              </details>
                            </td>
                          </tr>
                        ))
                      : null}
                  </Fragment>
                );
              })}
              {filtered.length === 0 ? (
                <tr>
                  <td colSpan={11} className="h-44 text-center text-sm text-gray-500">
                    {hasFilters ? (
                      <>
                        No runs match your filters.{" "}
                        <button type="button" onClick={clearFilters} className="font-medium text-violet-700">
                          Clear filters →
                        </button>
                      </>
                    ) : (
                      "No benchmark runs found for this period."
                    )}
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
