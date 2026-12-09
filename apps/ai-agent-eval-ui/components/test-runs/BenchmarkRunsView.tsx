"use client";

import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import dynamic from "next/dynamic";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  DatabaseZap,
  Download,
  Filter,
  FlaskConical,
  GitCompareArrows,
  Loader2,
  MoreHorizontal,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Square,
} from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { SectionCard } from "@/components/ui/SectionCard";
import { Pagination } from "@/components/ui/pagination";
import { MetricRadarChart, type RadarAxis } from "@/components/metrics/MetricRadarChart";
import { ScoreEvolutionChart } from "@/components/metrics/ScoreEvolutionChart";
import { useProgressJobs } from "@/components/progress/ProgressJobsProvider";
import { fetchBenchmarkRunDetail, deleteEvaluationRun, rerunEvaluationCases, stopEvaluationRun } from "@/lib/api/evaluation";
import { subscribeDashboardStream } from "@/lib/api/dashboard-events";
import { cn } from "@/lib/utils";
import type {
  BenchmarkRunDetail,
  TestRunSeries,
  TestRunVersion,
} from "@/types/evaluation-run-series";
import {
  formatDate,
  formatDuration,
  formatLatency,
  formatPercent,
  metricLabel,
  relativeTime,
  scoreTextTone,
} from "./benchmark-detail/format";
import { SummaryCards } from "./benchmark-detail/SummaryCards";
import { BenchmarkSummaryCard } from "./benchmark-detail/BenchmarkSummaryCard";
import { InsightsPanel } from "./benchmark-detail/InsightsPanel";
import { BreakdownBars } from "./benchmark-detail/BreakdownBars";
import { ExecutionComparisonTable } from "./benchmark-detail/ExecutionComparisonTable";
import { MetricScoresTable } from "./benchmark-detail/MetricScoresTable";
import { MetadataCard, caseModelLabel } from "./benchmark-detail/MetadataCard";
import { CopyableId } from "./benchmark-detail/CopyableId";
import { exportCasesToCsv } from "./benchmark-detail/csv-export";
import { ExecutionRowsMiniTable } from "./benchmark-detail/ExecutionRowsMiniTable";

function InlineLoadingFallback() {
  return (
    <div className="flex h-24 items-center justify-center">
      <Loader2 className="h-4 w-4 animate-spin text-text-tertiary" />
    </div>
  );
}

// Behind conditional UI toggles (expand a case's SQL / open compare mode),
// so lazy-loading keeps react-syntax-highlighter and the compare panel out
// of the initial benchmark view's bundle.
const SqlCodeBlock = dynamic(
  () =>
    import("./benchmark-detail/SqlCodeBlock").then((mod) => mod.SqlCodeBlock),
  { ssr: false, loading: InlineLoadingFallback },
);
const AddCasesToDatasetDialog = dynamic(
  () =>
    import("./AddCasesToDatasetDialog").then((mod) => mod.AddCasesToDatasetDialog),
  { ssr: false },
);
const CompareRunsPanel = dynamic(
  () =>
    import("./benchmark-detail/CompareRunsPanel").then(
      (mod) => mod.CompareRunsPanel,
    ),
  { ssr: false, loading: InlineLoadingFallback },
);

export type VisibleBenchmarkSeries = TestRunSeries & {
  visibleVersions: TestRunVersion[];
};

type BenchmarkRunsViewProps = {
  projectId: string;
  series: VisibleBenchmarkSeries[];
  onDetailChange?: (open: boolean) => void;
  /** Called after a version is deleted so the parent can drop it from state. */
  onRunDeleted?: (runId: string) => void;
};

type SortKey = "name" | "score" | "versions" | "date";

const difficulties = ["Simple", "Medium", "Hard", "Extra Hard"] as const;

// metricScores also carries per-difficulty pass rates (see difficultyScore
// below) under these normalized keys — real scoring metrics for the "Score
// metric" picker, not this breakdown data.
const difficultyMetricKeys = new Set(
  difficulties.map((difficulty) => difficulty.toLowerCase().replaceAll(" ", "_")),
);

function versionMetricScore(version: TestRunVersion, metric: string) {
  if (metric === "pass_rate") return version.passRate;
  if (metric === "avg_score") return version.avgScore;
  return version.metricScores[metric] ?? null;
}

function versionHasResults(version: TestRunVersion) {
  return version.totalCases > 0 || Object.keys(version.metricScores).length > 0;
}

// Comparisons ("vs previous", "global" averages) must only ever consider
// fully-scored runs — a run whose process was killed mid-execution never
// leaves status "running", so `isComplete` (real dataset coverage, computed
// server-side) is the only trustworthy signal here, not versionHasResults()
// (true the moment a single case finishes) and not status alone.
function versionIsComplete(version: TestRunVersion) {
  return version.isComplete;
}

function latestResultVersion(series: VisibleBenchmarkSeries) {
  return series.visibleVersions.find(versionHasResults) ?? null;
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
    if (normalized === "bird-mini" || normalized === "bird") return "BIRD mini";
    if (normalized === "bird-dev") return "BIRD dev";
    if (normalized === "bird-train") return "BIRD train";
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

const BENCHMARK_DESCRIPTIONS: Record<string, string> = {
  "bird-mini":
    "BIRD mini dev — 500-example lite slice for fast SQL agent iteration.",
  bird:
    "BIRD mini dev — 500-example lite slice for fast SQL agent iteration.",
  "bird-dev":
    "BIRD dev — full 1,534-example development split for official evaluation.",
  "bird-train":
    "BIRD train — 9,428-example training split for large-scale benchmarking.",
  spider: "Measures cross-domain text-to-SQL accuracy across complex, multi-table schemas.",
  wikisql: "Measures single-table text-to-SQL generation accuracy.",
  "spider2-lite": "Measures text-to-SQL accuracy against live cloud data warehouses.",
  beaver: "Measures enterprise text-to-SQL accuracy against real production database schemas.",
  relbench: "Measures relational deep-learning prediction accuracy over multi-table databases.",
};

function benchmarkDescription(series: TestRunSeries) {
  const benchmarkId = recordValue(series.benchmark, ["benchmarkId"]);
  return (
    (benchmarkId && BENCHMARK_DESCRIPTIONS[benchmarkId.toLowerCase()]) ??
    "Evaluates model performance against this benchmark's test cases."
  );
}

function modelName(series: TestRunSeries, version?: TestRunVersion | null) {
  const fromVersion = version?.model?.trim() || version?.agentVersion?.trim();
  if (fromVersion) return fromVersion;
  const latest = series.latest?.model?.trim() || series.latest?.agentVersion?.trim();
  if (latest) return latest;
  const config =
    series.benchmark?.["config"] &&
    typeof series.benchmark["config"] === "object"
      ? (series.benchmark["config"] as Record<string, unknown>)
      : null;
  return (
    recordValue(series.benchmark, ["model", "modelName"]) ??
    recordValue(config, ["model", "modelName"]) ??
    "Unknown model"
  );
}

function seriesModels(series: TestRunSeries) {
  const names = series.versions
    .map((version) => modelName(series, version))
    .filter(Boolean);
  return Array.from(new Set(names));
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

// Per-difficulty pass rate isn't computed for the list/series endpoint (it
// deliberately skips the per-case metadata scan that difficulty tagging
// needs — see the backend's evaluation.controller.ts comment), so most
// versions simply have no real "medium"/"hard" keys in metricScores. Returns
// null rather than falling back to the overall passRate, which would
// silently mislabel "no data for this tier" as "this tier scored the same
// as everything else." Real per-difficulty data is available once a run is
// opened (GET /benchmarks/runs/:runId/detail via the "By difficulty" panel).
function difficultyScore(version: TestRunVersion, difficulty: string): number | null {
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
  return null;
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
      <summary className="flex h-9 cursor-pointer list-none items-center gap-2 rounded-control border border-border bg-surface px-3 text-sm text-text-secondary">
        {label}
        {selected.size ? (
          <span className="rounded-full bg-accent-soft px-1.5 text-xs text-accent">
            {selected.size}
          </span>
        ) : null}
        <ChevronDown className="h-3.5 w-3.5" />
      </summary>
      <div className="absolute left-0 z-30 mt-2 min-w-52 rounded-card border border-border bg-surface p-2 shadow-xl">
        {values.map((value) => (
          <label
            key={value}
            className="flex cursor-pointer items-center gap-2 rounded px-2 py-2 text-sm hover:bg-accent-soft"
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
              className="accent-[#1F4B4A]"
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
    <section className="rounded-card border border-border bg-surface px-6 py-16 text-center">
      <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-accent-soft">
        <FlaskConical className="h-8 w-8 text-accent" />
      </div>
      <h2 className="mt-5 font-heading text-base font-semibold text-text-primary">
        No benchmark runs yet
      </h2>
      <p className="mt-2 text-sm text-text-secondary">
        Run your first benchmark to see scores here.
      </p>
      <Button asChild className="mt-5">
        <Link href={`/dashboard/projects/${encodeURIComponent(projectId)}/pipelines`}>
          <Play className="mr-2 h-4 w-4" />
          Run benchmark
        </Link>
      </Button>
    </section>
  );
}

type CaseMetric = BenchmarkRunDetail["cases"][number]["metrics"][number];
type ExecutionRowSample = NonNullable<NonNullable<CaseMetric["details"]>["execution"]>;

// The fine-grained SQL metric pack ("sql-fine-grained" in metric-pack.registry.ts) —
// execution accuracy plus four parser-derived F1s and one LLM-judged decomposition
// score. A case scored under the old flat "sql" pack won't have most of these, which
// is why the radar only renders once at least MIN_FINE_GRAINED_AXES are present.
const FINE_GRAINED_SQL_AXIS_KEYS = [
  "execution_accuracy",
  "table_retrieval_f1",
  "column_mapping_f1",
  "join_key_f1",
  "predicate_f1",
  "query_decomposition_score",
] as const;
const FINE_GRAINED_SQL_AXES: RadarAxis[] = FINE_GRAINED_SQL_AXIS_KEYS.map((key) => ({
  key,
  label: metricLabel(key),
}));
const MIN_FINE_GRAINED_AXES = 2;

function radarValuesFromScores(
  scoreByName: Map<string, number>,
): Record<string, number | null> | null {
  const present = FINE_GRAINED_SQL_AXES.filter((axis) => scoreByName.has(axis.key));
  if (present.length < MIN_FINE_GRAINED_AXES) return null;
  return Object.fromEntries(
    FINE_GRAINED_SQL_AXES.map((axis) => [axis.key, scoreByName.get(axis.key) ?? null]),
  );
}

function fineGrainedRadarValues(metrics: CaseMetric[]): Record<string, number | null> | null {
  return radarValuesFromScores(new Map(metrics.map((metric) => [metric.name, metric.score])));
}

// Same fine-grained axes as fineGrainedRadarValues, but averaged across the
// whole run (detail.metrics) instead of one case — this is what the
// benchmark overview shows in place of a single picked metric once a run has
// been scored with the sql-fine-grained pack.
function runRadarValues(
  metrics: BenchmarkRunDetail["metrics"],
): Record<string, number | null> | null {
  return radarValuesFromScores(new Map(metrics.map((item) => [item.name, item.avgScore])));
}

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

/** Same priority order as findExecutionSample, but for the score itself —
 *  what the "Execution Acc." table column shows. Falls back to the case's
 *  overall score for benchmarks with no execution-style metric. */
function primaryMetricScore(metrics: CaseMetric[], fallback: number): number {
  for (const name of EXECUTION_METRIC_PRIORITY) {
    const found = metrics.find((metric) => metric.name === name);
    if (found) return found.score;
  }
  return fallback;
}

function ExecutionResultTooltip({ execution }: { execution: ExecutionRowSample }) {
  return (
    <div className="pointer-events-none absolute left-1/2 top-full z-20 mt-2 hidden w-[32rem] max-w-[90vw] -translate-x-1/2 rounded-card bg-[#1e1e1e] p-3 text-xs text-white shadow-lg group-hover:block">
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
        <p className="mt-2 text-warn">
          Recomputed after the run — may not reflect the original run&apos;s data.
        </p>
      ) : null}
    </div>
  );
}

const CASE_PAGE_SIZE_OPTIONS = [10, 25, 50, 100] as const;

// Cases are filtered and paginated server-side (see GET
// /benchmarks/runs/:runId/detail) so a benchmark run with thousands of
// cases — each carrying full per-metric execution samples — never has to
// ship (or parse) more than one page's worth of case detail at a time.
export type CasesQueryState = {
  page: number;
  pageSize: (typeof CASE_PAGE_SIZE_OPTIONS)[number];
  search: string;
  result: "all" | "pass" | "fail";
  difficulty: string;
};

export const DEFAULT_CASES_QUERY: CasesQueryState = {
  page: 1,
  pageSize: 25,
  search: "",
  result: "all",
  difficulty: "all",
};

function BenchmarkDetailView({
  projectId,
  series,
  detail,
  metric,
  casesQuery,
  casesLoading,
  onCasesQueryChange,
  onBack,
  onRefresh,
  onVersionChange,
}: {
  projectId: string;
  series: VisibleBenchmarkSeries;
  detail: BenchmarkRunDetail;
  metric: string;
  casesQuery: CasesQueryState;
  casesLoading: boolean;
  onCasesQueryChange: (patch: Partial<CasesQueryState>) => void;
  onBack: () => void;
  onRefresh: () => void;
  onVersionChange: (runId: string) => void;
}) {
  const [searchInput, setSearchInput] = useState(casesQuery.search);
  const [expandedCase, setExpandedCase] = useState<string | null>(null);
  const [hoveredMetricKey, setHoveredMetricKey] = useState<string | null>(null);
  const [selectedCaseIds, setSelectedCaseIds] = useState<Set<string>>(new Set());
  const [rerunInFlight, setRerunInFlight] = useState(false);
  const [compareOpen, setCompareOpen] = useState(false);
  const [addToDatasetOpen, setAddToDatasetOpen] = useState(false);
  const { startOperation, finishOperation, failOperation } = useProgressJobs();

  // Debounce free-text search into a server refetch rather than firing a
  // request per keystroke; other filters (result/difficulty/page/pageSize)
  // change discretely so they call onCasesQueryChange directly.
  useEffect(() => {
    if (searchInput === casesQuery.search) return;
    const id = window.setTimeout(() => {
      onCasesQueryChange({ search: searchInput });
    }, 350);
    return () => window.clearTimeout(id);
  }, [searchInput, casesQuery.search, onCasesQueryChange]);

  // The current page of (already filtered) cases — the full run's cases
  // never all land in memory at once, so there's nothing left to slice here.
  const cases = detail.cases;
  const selectedVersion = series.visibleVersions.find(
    (version) => version.runId === detail.run.id,
  );
  const primaryScore = selectedVersion
    ? versionMetricScore(selectedVersion, metric)
    : detail.summary.passRate;
  const latestResultsRunId = latestResultVersion(series)?.runId;
  const radarValues = runRadarValues(detail.metrics);
  // Poll on real completeness (detail.run.isComplete, checked against actual
  // dataset coverage), not versionHasResults — that stopped polling the
  // moment a single case finished, long before the run was actually done.
  // A stopped run never reaches isComplete (it was cut short deliberately),
  // so terminal statuses also have to end polling or it'd run forever.
  const isTerminalRunStatus =
    detail.run.status === "completed" ||
    detail.run.status === "failed" ||
    detail.run.status === "stopped";
  const shouldPoll = rerunInFlight || (!detail.run.isComplete && !isTerminalRunStatus);

  useEffect(() => {
    if (!shouldPoll) return;
    const id = window.setInterval(onRefresh, 3000);
    return () => window.clearInterval(id);
  }, [onRefresh, shouldPoll]);

  useEffect(() => {
    const unsubscribe = subscribeDashboardStream({
      projectId,
      onEvent: (event) => {
        if (event.type !== "eval.run.completed") return;
        if (event.runId !== detail.run.id) return;
        setRerunInFlight(event.status === "running");
        onRefresh();
      },
    });
    return unsubscribe;
  }, [projectId, detail.run.id, onRefresh]);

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

  async function handleStopRun() {
    const operationId = startOperation({
      title: "Stopping run…",
      label: benchmarkName(series),
      dedupeKey: `stop-run-${detail.run.id}`,
    });
    try {
      await stopEvaluationRun(detail.run.id);
      onRefresh();
      finishOperation(operationId);
    } catch (error) {
      failOperation(
        operationId,
        error instanceof Error ? error.message : "Failed to stop run",
      );
    }
  }

  function handleExport() {
    const versionLabel = detail.run.version ?? `v${selectedVersion?.version ?? detail.run.id.slice(0, 8)}`;
    exportCasesToCsv(cases, `${benchmarkName(series)}-${versionLabel}-cases.csv`);
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <nav className="flex items-center gap-1.5 text-xs text-text-tertiary">
            <button type="button" onClick={onBack} className="font-medium hover:text-accent hover:underline">
              All benchmarks
            </button>
            <ChevronRight className="h-3 w-3 text-text-tertiary" />
            <span className="font-medium text-text-secondary">{benchmarkName(series)}</span>
          </nav>
          <h1 className="mt-2 font-heading text-2xl font-bold leading-tight text-text-primary">
            {benchmarkName(series)} · {benchmarkType(series)}
          </h1>
          <p className="mt-1 text-sm text-text-secondary">{benchmarkDescription(series)}</p>
          {!detail.run.isComplete ? (
            detail.run.status === "stopped" ? (
              <div className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-border bg-surface px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                <span className="h-1.5 w-1.5 rounded-full bg-text-tertiary" />
                Stopped — {detail.run.completedCases}/{detail.run.datasetSize} cases scored
              </div>
            ) : (
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[10.5px] font-semibold uppercase tracking-wide text-warn">
                  <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                  In progress ({detail.run.status}) — {detail.run.completedCases}/{detail.run.datasetSize} cases scored
                </div>
                <Button variant="outline" size="sm" onClick={() => void handleStopRun()}>
                  <Square className="mr-1.5 h-3 w-3" />
                  Stop run
                </Button>
              </div>
            )
          ) : null}
          <div className="mt-4 flex flex-wrap items-center gap-x-8 gap-y-3">
            {(
              [
                ["Dataset", series.datasetName],
                ["Run date", formatDate(detail.run.createdAt)],
                [
                  "Run ID",
                  <CopyableId
                    key="run-id"
                    value={detail.run.id}
                    truncate={8}
                    className="mt-0.5 text-[13px] font-semibold text-text-primary"
                  />,
                ],
                ["Total cases", detail.summary.totalCases.toLocaleString()],
                ["Duration", formatDuration(detail.run.createdAt, detail.run.completedAt)],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">{label}</p>
                <p className="mt-0.5 text-[13px] font-semibold text-text-primary">{value}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Benchmark version"
            value={detail.run.id}
            onChange={(event) => onVersionChange(event.target.value)}
            className="h-9 rounded-control border border-border bg-surface px-3 text-sm text-text-secondary"
          >
            {series.visibleVersions.map((version) => (
              <option key={version.runId} value={version.runId}>
                {version.isComplete ? "★ " : ""}
                v{version.version} · {modelName(series, version)} · {formatPercent(version.passRate)} ·{" "}
                {formatDate(version.createdAt)}
                {!version.isComplete
                  ? ` (${version.status}, ${version.completedCases}/${version.datasetSize} cases)`
                  : version.runId === latestResultsRunId
                    ? " (latest results)"
                    : ""}
              </option>
            ))}
          </select>
          <Button variant="outline" size="sm" onClick={() => setCompareOpen(true)}>
            <GitCompareArrows className="mr-1.5 h-3.5 w-3.5" />
            Compare runs
          </Button>
          <Button variant="outline" size="sm" onClick={handleExport}>
            <Download className="mr-1.5 h-3.5 w-3.5" />
            Export
          </Button>
        </div>
      </div>

      <BenchmarkSummaryCard summary={detail.run.benchmarkSummary} />

      <SummaryCards detail={detail} metric={metric} />

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <SectionCard title="Metric Analysis" className="xl:col-span-2" bodyClassName="flex items-center justify-center py-8">
          {radarValues ? (
            <MetricRadarChart
              axes={FINE_GRAINED_SQL_AXES}
              values={radarValues}
              hoveredKey={hoveredMetricKey}
              onHoverAxis={setHoveredMetricKey}
            />
          ) : (
            <div className="flex flex-col items-center gap-2 py-6 text-center">
              <p className={cn("font-heading text-5xl font-bold", scoreTextTone(primaryScore ?? 0))}>
                {primaryScore === null ? "—" : formatPercent(primaryScore)}
              </p>
              <p className="text-sm font-medium text-text-secondary">{metricLabel(metric)}</p>
              <p className="max-w-xs text-xs text-text-tertiary">
                Fine-grained metric breakdown isn&apos;t available for this run — it predates the
                sql-fine-grained pack or isn&apos;t a SQL benchmark.
              </p>
            </div>
          )}
        </SectionCard>
        <InsightsPanel detail={detail} />
      </div>

      {!detail.run.isComplete ? (
        <SectionCard title="Score evolution" description={`Run in progress (${detail.run.status})`}>
          <ScoreEvolutionChart scores={detail.scoreEvolution} />
        </SectionCard>
      ) : null}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <BreakdownBars title="By difficulty" rows={detail.difficulty} />
        <BreakdownBars title={`By ${domainLabel(series)}`} rows={detail.domains} />
      </div>

      <SectionCard
        title="Test cases"
        description={`${detail.summary.totalCases} total · click a row for full outputs`}
        bodyClassName="p-0"
        action={
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={selectedCaseIds.size === 0}
              onClick={() => setAddToDatasetOpen(true)}
              data-test="add-selected-to-dataset"
            >
              <DatabaseZap className="mr-1.5 h-3.5 w-3.5" />
              Add to dataset{selectedCaseIds.size > 0 ? ` (${selectedCaseIds.size})` : ""}
            </Button>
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
        }
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3 sm:px-6">
          <select
            value={casesQuery.difficulty}
            onChange={(event) => onCasesQueryChange({ difficulty: event.target.value })}
            className="h-9 rounded-control border border-border bg-surface px-2 text-sm"
          >
            <option value="all">All difficulties</option>
            {detail.difficultyOptions.map((difficulty) => (
              <option key={difficulty} value={difficulty}>{difficulty}</option>
            ))}
          </select>
          <select
            value={casesQuery.result}
            onChange={(event) =>
              onCasesQueryChange({ result: event.target.value as "all" | "pass" | "fail" })
            }
            className="h-9 rounded-control border border-border bg-surface px-2 text-sm"
          >
            <option value="all">All results</option>
            <option value="pass">Passed</option>
            <option value="fail">Failed</option>
          </select>
          <input
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Search cases…"
            className="h-9 rounded-control border border-border px-3 text-sm"
          />
        </div>
        <div className={cn("max-h-[640px] overflow-auto", casesLoading && "opacity-60")}>
          <table className="w-full table-fixed text-[13px]">
            <thead className="sticky top-0 z-10 border-b border-border bg-surface text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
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
                      className="h-4 w-4 rounded border-border accent-[#1F4B4A]"
                    />
                  ) : null}
                </th>
                <th className="w-12 px-2 py-3">#</th>
                <th className="min-w-[220px] px-3 py-3">Question</th>
                <th className="w-[90px] px-2 py-3">Status</th>
                <th className="w-[112px] px-2 py-3">Execution Acc.</th>
                <th className="w-[88px] px-2 py-3">Runtime</th>
                <th className="w-[112px] px-2 py-3">Difficulty</th>
                <th className="hidden w-[140px] px-2 py-3 lg:table-cell">Model</th>
                <th className="hidden w-[128px] px-2 py-3 xl:table-cell">Domain</th>
                <th className="w-10 px-2 py-3" />
              </tr>
            </thead>
            <tbody>
              {cases.map((item, rowIndex) => {
                const executionSample = findExecutionSample(item.metrics);
                return (
                <Fragment key={item.id}>
                  <tr
                    onClick={() =>
                      setExpandedCase((current) => current === item.id ? null : item.id)
                    }
                    className={cn(
                      "cursor-pointer border-l-4 border-t border-border border-l-transparent transition-colors hover:bg-accent-soft/50",
                      rowIndex % 2 === 1 && "bg-background/60",
                      expandedCase === item.id && "border-l-accent bg-accent-soft hover:bg-accent-soft",
                    )}
                  >
                    <td className="px-2 py-4" onClick={(event) => event.stopPropagation()}>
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
                          className="h-4 w-4 rounded border-border accent-[#1F4B4A]"
                        />
                      ) : null}
                    </td>
                    <td className="px-2 py-4 font-mono text-text-tertiary">
                      {String(item.index).padStart(3, "0")}
                    </td>
                    <td className="px-3 py-4 font-medium text-text-primary">
                      <span className="block truncate" title={item.question}>{item.question}</span>
                    </td>
                    <td className="group relative px-2 py-4">
                      <span className={cn("rounded-full px-2.5 py-1 text-xs font-semibold", item.passed ? "bg-success-soft text-success" : "bg-error-soft text-error")}>
                        {item.passed ? "PASS" : "FAIL"}
                      </span>
                      {executionSample ? <ExecutionResultTooltip execution={executionSample} /> : null}
                    </td>
                    <td className={cn("px-2 py-4 font-semibold", item.passed ? "text-success" : "text-error")}>
                      {formatPercent(primaryMetricScore(item.metrics, item.score))}
                    </td>
                    <td className="px-2 py-4 text-text-secondary">{formatLatency(item.latencyMs)}</td>
                    <td className="px-2 py-4 capitalize text-text-secondary">{item.difficulty}</td>
                    <td
                      className="hidden max-w-[140px] truncate px-2 py-4 font-mono text-xs text-text-secondary lg:table-cell"
                      title={caseModelLabel(item, detail.run.model)}
                    >
                      {caseModelLabel(item, detail.run.model)}
                    </td>
                    <td className="hidden truncate px-2 py-4 capitalize text-text-secondary xl:table-cell">
                      {item.domain}
                    </td>
                    <td className="px-2 py-4 text-text-tertiary">
                      <ChevronRight className={cn("h-4 w-4 transition-transform", expandedCase === item.id && "rotate-90")} />
                    </td>
                  </tr>
                  {expandedCase === item.id ? (
                    <tr className="border-t border-border bg-accent-soft/40">
                      <td colSpan={10} className="p-5">
                        <div className="grid grid-cols-1 gap-6 xl:grid-cols-[65fr_35fr]">
                          <div className="min-w-0 space-y-4">
                            <div>
                              <p className="text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">Question</p>
                              <p className="mt-2 whitespace-pre-wrap text-[13px] text-text-secondary">{item.question}</p>
                            </div>
                            <div className="space-y-3">
                              <SqlCodeBlock
                                label="Predicted SQL"
                                code={item.predictedSql}
                                results={
                                  executionSample
                                    ? { rows: executionSample.predictedRows, totalCount: executionSample.predictedRowCount }
                                    : undefined
                                }
                              />
                              <SqlCodeBlock
                                label="Ground Truth SQL"
                                code={item.goldenSql}
                                results={
                                  executionSample
                                    ? { rows: executionSample.goldenRows, totalCount: executionSample.goldenRowCount }
                                    : undefined
                                }
                              />
                            </div>
                            {executionSample ? (
                              <div>
                                <p className="mb-2 text-[10.5px] font-semibold uppercase tracking-wide text-text-tertiary">
                                  Execution comparison
                                </p>
                                <ExecutionComparisonTable execution={executionSample} />
                              </div>
                            ) : null}
                          </div>
                          <div className="min-w-0 space-y-4">
                            {(() => {
                              const caseRadarValues = fineGrainedRadarValues(item.metrics);
                              if (!caseRadarValues) return null;
                              return (
                                <div className="flex justify-center">
                                  <MetricRadarChart
                                    axes={FINE_GRAINED_SQL_AXES}
                                    values={caseRadarValues}
                                    color={item.passed ? "#1F7A4C" : "#B0402C"}
                                    hoveredKey={hoveredMetricKey}
                                    onHoverAxis={setHoveredMetricKey}
                                    className="h-full w-full max-w-[260px]"
                                  />
                                </div>
                              );
                            })()}
                            <MetricScoresTable
                              metrics={item.metrics}
                              hoveredMetricKey={hoveredMetricKey}
                              onHoverMetric={setHoveredMetricKey}
                            />
                            <MetadataCard
                              item={item}
                              seriesVersion={selectedVersion?.version ?? detail.run.version}
                              runModel={detail.run.model}
                            />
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
                  <td colSpan={10} className="py-12 text-center">
                    <p className="text-sm text-text-secondary">
                      No test cases match the current filters.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setSearchInput("");
                        onCasesQueryChange({ search: "", result: "all", difficulty: "all" });
                      }}
                      className="mt-2 text-sm font-medium text-accent"
                    >
                      Clear filters
                    </button>
                  </td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
        {cases.length > 0 ? (
          <div className="flex flex-col items-center gap-2 border-t border-border px-4 py-3 sm:flex-row sm:justify-between">
            <label className="flex items-center gap-2 text-xs text-text-secondary">
              Rows per page
              <select
                value={detail.casesPagination.pageSize}
                onChange={(event) =>
                  onCasesQueryChange({
                    pageSize: Number(event.target.value) as (typeof CASE_PAGE_SIZE_OPTIONS)[number],
                  })
                }
                className="h-8 rounded-control border border-border bg-surface px-2 text-xs text-text-secondary"
              >
                {CASE_PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size}</option>
                ))}
              </select>
            </label>
            <Pagination
              pageIndex={detail.casesPagination.page - 1}
              totalPages={detail.casesPagination.totalPages}
              onPageChange={(pageIndex) => onCasesQueryChange({ page: pageIndex + 1 })}
              className="border-t-0 px-0 py-0"
            />
          </div>
        ) : null}
      </SectionCard>

      {compareOpen ? <CompareRunsPanel series={series} onClose={() => setCompareOpen(false)} /> : null}
      {addToDatasetOpen ? (
        <AddCasesToDatasetDialog
          projectId={projectId}
          targets={[
            { runId: detail.run.id, exampleIds: Array.from(selectedCaseIds) },
          ]}
          summary={`${selectedCaseIds.size} selected case${selectedCaseIds.size === 1 ? "" : "s"}`}
          onClose={() => setAddToDatasetOpen(false)}
          onAdded={({ datasetName, count }) => {
            setAddToDatasetOpen(false);
            setSelectedCaseIds(new Set());
            finishOperation(
              startOperation({
                title: `Added ${count} case${count === 1 ? "" : "s"} to ${datasetName}`,
                label: benchmarkName(series),
                dedupeKey: `add-to-dataset-${detail.run.id}-${Date.now()}`,
              }),
            );
          }}
        />
      ) : null}
    </div>
  );
}

export function BenchmarkRunsView({
  projectId,
  series,
  onDetailChange,
  onRunDeleted,
}: BenchmarkRunsViewProps) {
  const { startOperation, finishOperation, failOperation } = useProgressJobs();
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [benchmarkFilter, setBenchmarkFilter] = useState<Set<string>>(new Set());
  const [difficultyFilter, setDifficultyFilter] = useState<Set<string>>(new Set());
  const [domainFilter, setDomainFilter] = useState<Set<string>>(new Set());
  const [modelFilter, setModelFilter] = useState<Set<string>>(new Set());
  const [minimumScore, setMinimumScore] = useState(0);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [sortKey, setSortKey] = useState<SortKey>("date");
  const [sortAscending, setSortAscending] = useState(false);
  const [selectedSeries, setSelectedSeries] =
    useState<VisibleBenchmarkSeries | null>(null);
  const [runSelection, setRunSelection] = useState<{
    runIds: Set<string>;
    dialogOpen: boolean;
    notice: string | null;
  }>({ runIds: new Set(), dialogOpen: false, notice: null });
  const [detail, setDetail] = useState<BenchmarkRunDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [casesQuery, setCasesQuery] = useState<CasesQueryState>(DEFAULT_CASES_QUERY);
  const [casesLoading, setCasesLoading] = useState(false);
  const detailRequestRef = useRef<AbortController | null>(null);
  // Guards refreshDetail against overlapping calls. It's invoked from three
  // places — the 3s poll interval, the SSE "run completed" handler, and the
  // manual refresh button — none of which used to wait for a prior refresh
  // to land. On a run with large per-row metadata, one refresh can take far
  // longer than 3s, so the poll stacked duplicate full-run queries on top of
  // each other (unbounded, since the DB pool just queues them) until Postgres
  // ran out of memory and crashed. Skipping a tick while one is in flight
  // keeps at most one refreshDetail request outstanding at a time.
  const refreshInFlightRef = useRef(false);
  const metricOptions = useMemo(() => {
    const stored = Array.from(
      new Set(
        series.flatMap((item) =>
          item.visibleVersions.flatMap((version) =>
            Object.keys(version.metricScores),
          ),
        ),
      ),
    ).filter(
      (metric) =>
        !metric.toLowerCase().includes("latency") &&
        !difficultyMetricKeys.has(metric),
    );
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
  const models = useMemo(
    () => Array.from(new Set(series.flatMap(seriesModels))).sort((a, b) => a.localeCompare(b)),
    [series],
  );
  const hasFilters =
    benchmarkFilter.size + difficultyFilter.size + domainFilter.size + modelFilter.size > 0 ||
    minimumScore > 0;

  const filtered = useMemo(() => {
    const result = series.filter((item) => {
      const latest = item.visibleVersions[0];
      if (!latest || latest.passRate * 100 < minimumScore) return false;
      if (benchmarkFilter.size && !benchmarkFilter.has(benchmarkName(item))) return false;
      if (domainFilter.size && !domainFilter.has(domainName(item))) return false;
      if (
        modelFilter.size &&
        !seriesModels(item).some((model) => modelFilter.has(model))
      ) {
        return false;
      }
      if (
        difficultyFilter.size &&
        !Array.from(difficultyFilter).some(
          (difficulty) => (difficultyScore(latest, difficulty) ?? 0) > 0,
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
    modelFilter,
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
    // The absolute latest version, full stop — not latestResultVersion()
    // (skips any version with zero results yet). That meant a brand-new run
    // that hadn't scored its first case fell through to an older, already-
    // finished run instead, making it impossible to click into and watch the
    // one actually in progress.
    runId = item.visibleVersions[0]?.runId,
  ) {
    if (!runId) return;
    // Switching to a version of the same open series keeps the user's
    // search/result/difficulty filters (only the page resets); opening a
    // different series starts fresh — same semantics as before, just backed
    // by server state now instead of BenchmarkDetailView's own useState.
    const sameSeries = selectedSeries?.id === item.id;
    const nextCasesQuery: CasesQueryState = sameSeries
      ? { ...casesQuery, page: 1 }
      : { ...DEFAULT_CASES_QUERY, pageSize: casesQuery.pageSize };
    detailRequestRef.current?.abort();
    const controller = new AbortController();
    detailRequestRef.current = controller;
    setSelectedSeries(item);
    setCasesQuery(nextCasesQuery);
    onDetailChange?.(true);
    // Keep the previous detail painted while the next run loads so rapid
    // version switches don't flash a full-page spinner / feel "stuck".
    if (!sameSeries || !detail) {
      setDetail(null);
    }
    setDetailLoading(true);
    setDetailError(null);
    try {
      const next = await fetchBenchmarkRunDetail(
        runId,
        nextCasesQuery,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      setDetail(next);
    } catch {
      if (controller.signal.aborted) return;
      setDetail(null);
      setDetailError("Could not load this benchmark run.");
    } finally {
      if (!controller.signal.aborted) setDetailLoading(false);
    }
  }

  async function refreshDetail(runId: string) {
    if (refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    try {
      setDetail(await fetchBenchmarkRunDetail(runId, casesQuery));
      setDetailError(null);
    } catch {
      // Keep the current detail visible; the next poll or manual refresh can recover.
    } finally {
      refreshInFlightRef.current = false;
    }
  }

  async function deleteVersion(item: VisibleBenchmarkSeries, version: TestRunVersion) {
    const label = `${benchmarkName(item)} v${version.version}`;
    if (
      !window.confirm(
        `Delete ${label}? This permanently removes the run and all its case results.`,
      )
    ) {
      return;
    }
    const operationId = startOperation({
      title: "Deleting run…",
      label,
      dedupeKey: `delete-run-${version.runId}`,
    });
    try {
      await deleteEvaluationRun(version.runId);
      if (detail?.run.id === version.runId) {
        setDetail(null);
        setSelectedSeries(null);
        onDetailChange?.(false);
      }
      onRunDeleted?.(version.runId);
      finishOperation(operationId);
    } catch (error) {
      failOperation(
        operationId,
        error instanceof Error ? error.message : "Failed to delete run",
      );
    }
  }

  async function updateCasesQuery(patch: Partial<CasesQueryState>) {
    if (!detail) return;
    // Any change other than an explicit page navigation should land back on
    // page 1 — a stale page number from a previous filter is rarely valid
    // for the new one.
    const next: CasesQueryState = {
      ...casesQuery,
      ...patch,
      page: patch.page ?? 1,
    };
    setCasesQuery(next);
    setCasesLoading(true);
    detailRequestRef.current?.abort();
    const controller = new AbortController();
    detailRequestRef.current = controller;
    try {
      const response = await fetchBenchmarkRunDetail(
        detail.run.id,
        next,
        controller.signal,
      );
      if (controller.signal.aborted) return;
      // Keep the already-painted summary/metrics shell; only swap the cases
      // page payload so pagination feels like a table refresh, not a reload.
      setDetail((current) =>
        current
          ? {
              ...response,
              run: current.run.id === response.run.id ? current.run : response.run,
              summary: response.summary,
              metrics: response.metrics,
              difficulty: response.difficulty,
              domains: response.domains,
              difficultyOptions: response.difficultyOptions,
              scoreEvolution: response.scoreEvolution,
              casesPagination: response.casesPagination,
              cases: response.cases,
            }
          : response,
      );
    } catch {
      if (controller.signal.aborted) return;
      // Keep the previously loaded page visible; the user can retry via the controls.
    } finally {
      if (!controller.signal.aborted) setCasesLoading(false);
    }
  }

  if (selectedSeries) {
    if (detailLoading && !detail) {
      return (
        <section className="flex min-h-72 items-center justify-center rounded-card border border-border bg-surface text-sm text-text-secondary">
          Loading benchmark metrics and cases…
        </section>
      );
    }
    if (detailError || !detail) {
      return (
        <section className="rounded-card border border-border bg-surface p-8 text-center">
          <p className="text-sm text-text-secondary">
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
        projectId={projectId}
        series={selectedSeries}
        detail={detail}
        onBack={() => {
          detailRequestRef.current?.abort();
          setSelectedSeries(null);
          setDetail(null);
          onDetailChange?.(false);
        }}
        metric={selectedMetric}
        casesQuery={casesQuery}
        casesLoading={casesLoading || detailLoading}
        onCasesQueryChange={(patch) => void updateCasesQuery(patch)}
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
  const totalVersions = filtered.reduce((sum, item) => sum + item.visibleVersions.length, 0);
  const clearFilters = () => {
    setBenchmarkFilter(new Set());
    setDifficultyFilter(new Set());
    setDomainFilter(new Set());
    setModelFilter(new Set());
    setMinimumScore(0);
  };
  const toggleRunSelection = (runId: string) =>
    setRunSelection((current) => {
      const runIds = new Set(current.runIds);
      if (runIds.has(runId)) runIds.delete(runId);
      else runIds.add(runId);
      return { ...current, runIds, notice: null };
    });

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-4 border-b border-border pb-5 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-heading text-lg font-semibold text-text-primary">
            Benchmark overview
          </h2>
          <p className="mt-1 text-sm text-text-secondary">
            {series.length} benchmarks
            {lastRun ? ` · last run ${relativeTime(lastRun)}` : ""}
          </p>
          <p className="mt-2 max-w-2xl text-sm text-text-secondary">
            Review the latest result for each benchmark, then open one to
            inspect its versions, stored metrics, breakdowns, and test cases.
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-text-secondary">
            Score metric
            <select
              value={selectedMetric}
              onChange={(event) => setSelectedMetric(event.target.value)}
              className="mt-1 block h-9 min-w-48 rounded-control border border-border bg-surface px-3 text-sm text-text-primary"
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
              href={`/dashboard/projects/${encodeURIComponent(projectId)}/pipelines`}
            >
              <Play className="mr-2 h-4 w-4" />
              Run benchmark
            </Link>
          </Button>
        </div>
      </div>

      <section className="rounded-card border border-border bg-surface">
        <button
          type="button"
          onClick={() => setFiltersOpen((value) => !value)}
          className="flex w-full items-center justify-between px-5 py-4 text-left"
        >
          <span className="inline-flex items-center gap-2 text-sm font-semibold text-text-primary">
            <Filter className="h-4 w-4" />
            Select filters
          </span>
          <ChevronDown className={cn("h-4 w-4 text-text-tertiary transition-transform", filtersOpen && "rotate-180")} />
        </button>
        {filtersOpen ? (
          <div className="flex flex-wrap items-end gap-3 border-t border-border px-5 py-4">
            <MultiSelectFilter label="Benchmark name" values={names} selected={benchmarkFilter} onChange={setBenchmarkFilter} />
            <MultiSelectFilter label="Difficulty" values={[...difficulties]} selected={difficultyFilter} onChange={setDifficultyFilter} />
            <MultiSelectFilter label="Domain" values={domains} selected={domainFilter} onChange={setDomainFilter} />
            <MultiSelectFilter label="Model" values={models} selected={modelFilter} onChange={setModelFilter} />
            <label className="min-w-52 text-xs font-medium text-text-secondary">
              Score range: {minimumScore}–100%
              <input
                type="range"
                min="0"
                max="100"
                value={minimumScore}
                onChange={(event) => setMinimumScore(Number(event.target.value))}
                className="mt-2 block w-full accent-[#1F4B4A]"
              />
            </label>
            {hasFilters ? (
              <button type="button" onClick={clearFilters} className="h-9 text-sm font-medium text-accent hover:opacity-80">
                Clear filters
              </button>
            ) : null}
          </div>
        ) : null}
      </section>

      <section className="overflow-hidden rounded-card border border-border bg-surface">
        <div className="flex flex-col gap-3 border-b border-border px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className="font-heading text-[13px] font-semibold text-text-primary">Benchmark runs</h2>
            <p className="mt-1 text-sm text-text-secondary">
              {filtered.length} grouped benchmarks · {totalVersions} total versions
            </p>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={runSelection.runIds.size === 0}
              onClick={() =>
                setRunSelection((current) => ({ ...current, dialogOpen: true }))
              }
              data-test="add-selected-runs-to-dataset"
            >
              <DatabaseZap className="mr-1.5 h-3.5 w-3.5" />
              Add to dataset
              {runSelection.runIds.size > 0 ? ` (${runSelection.runIds.size})` : ""}
            </Button>
            <SlidersHorizontal className="h-4 w-4 text-text-tertiary" />
            <select
              value={sortKey}
              onChange={(event) => setSortKey(event.target.value as SortKey)}
              className="h-8 rounded-control border border-border bg-surface px-2 text-xs text-text-secondary"
            >
              <option value="date">Last run</option>
              <option value="name">Benchmark</option>
              <option value="score">Score</option>
              <option value="versions">Versions</option>
            </select>
            <button
              type="button"
              onClick={() => setSortAscending((value) => !value)}
              className="h-8 rounded-control border border-border px-2 text-xs text-text-secondary"
            >
              {sortAscending ? "Ascending" : "Descending"}
            </button>
          </div>
        </div>
        {runSelection.notice ? (
          <p
            className="border-b border-border bg-success-soft px-5 py-2 text-sm text-success"
            data-test="add-to-dataset-notice"
          >
            {runSelection.notice}
          </p>
        ) : null}
        <div className="overflow-x-auto">
          <table className="w-full min-w-[1120px] text-sm">
            <thead className="border-b border-border bg-background/70 text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
              <tr>
                <th className="w-10 px-4 py-3" title="Select runs to add to a dataset" />
                <th className="w-10 px-4 py-3" />
                <th className="px-4 py-3">Version</th>
                <th className="px-4 py-3">Score</th>
                <th className="px-4 py-3">Model</th>
                <th className="px-4 py-3">Latency</th>
                <th className="px-4 py-3">Cases</th>
                <th className="px-4 py-3">Date</th>
                <th className="px-4 py-3">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const completeVersions = item.visibleVersions.filter(versionIsComplete);
                // The Score column reflects the latest version that actually
                // finished scoring its dataset, not just the latest attempt —
                // an in-progress or killed run's partial pass rate isn't a
                // real score to compare against.
                const scoredVersion = completeVersions[0] ?? null;
                const isExpanded = expanded.has(item.id);
                return (
                  <Fragment key={item.id}>
                    <tr className="border-b border-border bg-background/60 font-medium">
                      <td className="px-4 py-4">
                        {scoredVersion ? (
                          <input
                            type="checkbox"
                            aria-label={`Select latest run of ${benchmarkName(item)}`}
                            title="Select the latest scored run to add its cases to a dataset"
                            checked={runSelection.runIds.has(scoredVersion.runId)}
                            onChange={() => toggleRunSelection(scoredVersion.runId)}
                            data-test="select-run"
                          />
                        ) : null}
                      </td>
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => {
                            const next = new Set(expanded);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            setExpanded(next);
                          }}
                          className="rounded p-1 hover:bg-accent-soft"
                        >
                          {isExpanded ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
                        </button>
                      </td>
                      <td className="px-4 py-4">
                        <button
                          type="button"
                          onClick={() => void openDetail(item)}
                          className="text-left text-text-primary hover:text-accent"
                        >
                          {benchmarkName(item)}
                        </button>
                        <Badge variant="sample" className="ml-2">Benchmark</Badge>
                      </td>
                      <td className="px-4 py-4 text-text-primary">
                        {scoredVersion ? formatPercent(scoredVersion.passRate) : "—"}
                      </td>
                      <td
                        className="max-w-[220px] truncate px-4 py-4 font-mono text-xs text-text-secondary"
                        title={scoredVersion ? modelName(item, scoredVersion) : undefined}
                      >
                        {scoredVersion ? modelName(item, scoredVersion) : "—"}
                      </td>
                      <td className="px-4 py-4 text-text-secondary">
                        {scoredVersion ? formatLatency(scoredVersion.avgLatencyMs) : "—"}
                      </td>
                      <td className="px-4 py-4 text-text-secondary">
                        {scoredVersion ? scoredVersion.totalCases : "—"}
                      </td>
                      <td className="px-4 py-4 text-text-secondary">
                        {scoredVersion ? formatDate(scoredVersion.createdAt) : "—"}
                      </td>
                      <td className="px-4 py-4">
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/dashboard/projects/${encodeURIComponent(projectId)}/pipelines`}>
                            <Play className="mr-1.5 h-3.5 w-3.5" />
                            Run again
                          </Link>
                        </Button>
                      </td>
                    </tr>
                    {isExpanded
                      ? item.visibleVersions.map((version) => (
                          <tr key={version.runId} className="border-b border-border text-[13px] font-normal hover:bg-accent-soft/40">
                            <td className="px-4 py-3">
                              <input
                                type="checkbox"
                                aria-label={`Select run v${version.version}`}
                                title="Select this run to add its cases to a dataset"
                                checked={runSelection.runIds.has(version.runId)}
                                onChange={() => toggleRunSelection(version.runId)}
                                data-test="select-run"
                              />
                            </td>
                            <td />
                            <td className="py-3 pl-10 pr-4">
                              <span className="rounded-full bg-border/50 px-2 py-1 font-medium text-text-secondary">v{version.version}</span>
                            </td>
                            <td className="px-4 py-3 font-medium text-text-primary">{formatPercent(version.passRate)}</td>
                            <td className="max-w-[220px] truncate px-4 py-3 font-mono text-xs text-text-secondary" title={modelName(item, version)}>
                              {modelName(item, version)}
                            </td>
                            <td className="px-4 py-3 text-text-secondary">
                              {formatLatency(version.avgLatencyMs)}
                            </td>
                            <td className="px-4 py-3 text-text-secondary">{version.totalCases}</td>
                            <td className="px-4 py-3 text-text-secondary">{formatDate(version.createdAt)}</td>
                            <td className="px-4 py-3">
                              <details className="relative">
                                <summary className="inline-flex cursor-pointer list-none rounded p-1.5 hover:bg-accent-soft">
                                  <MoreHorizontal className="h-4 w-4" />
                                </summary>
                                <div className="absolute right-0 z-20 mt-1 w-40 rounded-card border border-border bg-surface p-1 shadow-xl">
                                  <button
                                    type="button"
                                    onClick={() => void openDetail(item, version.runId)}
                                    className="block w-full rounded px-3 py-2 text-left text-xs hover:bg-accent-soft"
                                  >
                                    View details
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void deleteVersion(item, version)}
                                    className="block w-full rounded px-3 py-2 text-left text-xs text-error hover:bg-accent-soft"
                                  >
                                    Delete
                                  </button>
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
                  <td colSpan={9} className="h-44 text-center text-sm text-text-secondary">
                    {hasFilters ? (
                      <>
                        No runs match your filters.{" "}
                        <button type="button" onClick={clearFilters} className="font-medium text-accent">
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

      {runSelection.dialogOpen ? (
        <AddCasesToDatasetDialog
          projectId={projectId}
          targets={Array.from(runSelection.runIds, (runId) => ({ runId }))}
          summary={`${runSelection.runIds.size} selected run${runSelection.runIds.size === 1 ? "" : "s"} (all cases)`}
          onClose={() =>
            setRunSelection((current) => ({ ...current, dialogOpen: false }))
          }
          onAdded={({ datasetName, count }) =>
            setRunSelection({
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
