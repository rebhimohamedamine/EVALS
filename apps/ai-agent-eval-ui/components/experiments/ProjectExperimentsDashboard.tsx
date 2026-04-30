"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { ArrowUpDown, Download, GitCompare, Play, Search, SquareArrowOutUpRight } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  EvaluationCase,
  EvaluationRun,
  ExperimentsDashboardData,
  FailureCategory,
  RunMetricPoint,
} from "@/types/experiments";

type RunSortKey = "createdAt" | "exactMatch" | "executionAccuracy" | "latencyAvgMs";

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 1 ? 3 : 2,
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

function formatMs(value: number) {
  if (!Number.isFinite(value) || value <= 0) {
    return "0 ms";
  }

  if (value < 1000) {
    return `${Math.round(value).toLocaleString()} ms`;
  }

  return `${(value / 1000).toFixed(2)} s`;
}

function formatDeltaMs(value: number) {
  const sign = value < 0 ? "-" : "+";
  const absolute = Math.abs(value);

  if (absolute < 1000) {
    return `${sign}${Math.round(absolute).toLocaleString()} ms`;
  }

  return `${sign}${(absolute / 1000).toFixed(2)} s`;
}

function truncateText(value: string, max = 96) {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function getRunStatusClass(status: EvaluationRun["runStatus"]) {
  switch (status) {
    case "completed":
      return "rounded-full bg-emerald-100 text-emerald-700";
    case "running":
      return "rounded-full bg-sky-100 text-sky-700";
    case "reviewed":
      return "rounded-full bg-violet-100 text-violet-700";
    default:
      return "rounded-full bg-rose-100 text-rose-700";
  }
}

function getCaseStatusClass(status: EvaluationCase["executionResult"] | EvaluationCase["exactMatchResult"]) {
  switch (status) {
    case "Passed":
      return "rounded-full bg-emerald-100 text-emerald-700";
    case "Reviewed":
      return "rounded-full bg-violet-100 text-violet-700";
    case "Pending":
      return "rounded-full bg-slate-100 text-slate-700";
    default:
      return "rounded-full bg-rose-100 text-rose-700";
  }
}

function getFailureClass(category: FailureCategory) {
  return category === "None"
    ? "rounded-full bg-emerald-50 text-emerald-700"
    : "rounded-full bg-amber-100 text-amber-700";
}

function getDifficultyScale(score: number) {
  if (score >= 0.85) {
    return "Excellent";
  }
  if (score >= 0.65) {
    return "Good";
  }
  if (score >= 0.45) {
    return "Risky";
  }
  return "Poor";
}

function getSqlDiffSegments(source: string, other: string) {
  let start = 0;
  while (
    start < source.length &&
    start < other.length &&
    source[start]?.toLowerCase() === other[start]?.toLowerCase()
  ) {
    start += 1;
  }

  let sourceEnd = source.length - 1;
  let otherEnd = other.length - 1;
  while (
    sourceEnd >= start &&
    otherEnd >= start &&
    source[sourceEnd]?.toLowerCase() === other[otherEnd]?.toLowerCase()
  ) {
    sourceEnd -= 1;
    otherEnd -= 1;
  }

  return {
    prefix: source.slice(0, start),
    changed: source.slice(start, sourceEnd + 1),
    suffix: source.slice(sourceEnd + 1),
  };
}

function SqlDiffBlock({
  label,
  value,
  comparedTo,
  accent,
}: {
  label: string;
  value: string | null;
  comparedTo: string | null;
  accent: "emerald" | "violet";
}) {
  if (!value) {
    return (
      <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50 p-4">
        <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">{label}</p>
        <p className="mt-3 text-sm text-gray-500">No SQL recorded for this case.</p>
      </div>
    );
  }

  const diff = comparedTo ? getSqlDiffSegments(value, comparedTo) : { prefix: "", changed: value, suffix: "" };
  const highlightClass =
    accent === "emerald" ? "bg-emerald-100/80 text-emerald-900" : "bg-violet-100/80 text-violet-900";

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">{label}</p>
      <pre className="mt-3 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-gray-50 p-4 font-mono text-xs leading-6 text-gray-800">
        <span>{diff.prefix}</span>
        <span className={cn("rounded px-1", highlightClass)}>{diff.changed || " "}</span>
        <span>{diff.suffix}</span>
      </pre>
    </div>
  );
}

function SummaryCard({
  label,
  value,
  detail,
  trend,
}: {
  label: string;
  value: string;
  detail?: string;
  trend?: RunMetricPoint[];
}) {
  return (
    <article className="rounded-[26px] border border-gray-200 bg-white p-4 shadow-sm">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">{label}</p>
      <p className="mt-2 text-2xl font-semibold text-gray-900">{value}</p>
      {detail ? <p className="mt-1 text-sm text-gray-500">{detail}</p> : null}
      {trend && trend.length > 0 ? (
        <div className="mt-4 flex h-12 items-end gap-1">
          {trend.map((point) => (
            <div key={point.label} className="flex flex-1 flex-col items-center gap-1">
              <div
                className="w-full rounded-full bg-violet-200"
                style={{ height: `${Math.max(10, Math.round(point.value * 100))}%` }}
                title={`${point.label}: ${Math.round(point.value * 100)}%`}
              />
              <span className="text-[10px] text-gray-400">{point.label}</span>
            </div>
          ))}
        </div>
      ) : null}
    </article>
  );
}

function MetricDeltaCell({
  label,
  run,
  formatter,
}: {
  label: string;
  run: EvaluationRun;
  formatter: (run: EvaluationRun) => string;
}) {
  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4">
      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">{label}</p>
      <p className="mt-2 text-sm font-semibold text-gray-900">{formatter(run)}</p>
    </div>
  );
}

function ExportButton({ filename, payload }: { filename: string; payload: unknown }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      onClick={() => {
        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);
      }}
    >
      <Download className="mr-2 h-4 w-4" />
      Export Results
    </Button>
  );
}

export function ProjectExperimentsDashboard({ data }: { data: ExperimentsDashboardData }) {
  const [datasetFilter, setDatasetFilter] = useState("all");
  const [modelFilter, setModelFilter] = useState("all");
  const [benchmarkFilter, setBenchmarkFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateRange, setDateRange] = useState("all");
  const [promptVersionFilter, setPromptVersionFilter] = useState("all");
  const [runSearch, setRunSearch] = useState("");
  const [sortBy, setSortBy] = useState<RunSortKey>("createdAt");
  const [selectedRunIds, setSelectedRunIds] = useState<string[]>([]);
  const [activeRunId, setActiveRunId] = useState<string | null>(data.runs[0]?.id ?? null);
  const [caseSearch, setCaseSearch] = useState("");
  const [sqlSearch, setSqlSearch] = useState("");
  const [failedOnly, setFailedOnly] = useState(false);
  const [failureFilter, setFailureFilter] = useState("all");
  const [databaseFilter, setDatabaseFilter] = useState("all");
  const [annotationFilter, setAnnotationFilter] = useState("all");
  const [activeCaseId, setActiveCaseId] = useState<string | null>(null);

  const filteredRuns = useMemo(() => {
    const now = Date.now();

    return data.runs
      .filter((run) => {
        const query = runSearch.trim().toLowerCase();
        const matchesQuery =
          query.length === 0 ||
          run.runName.toLowerCase().includes(query) ||
          run.datasetName.toLowerCase().includes(query) ||
          run.modelUsed.toLowerCase().includes(query);

        const matchesDataset = datasetFilter === "all" || run.datasetName === datasetFilter;
        const matchesModel = modelFilter === "all" || run.modelUsed === modelFilter;
        const matchesBenchmark = benchmarkFilter === "all" || run.benchmarkType === benchmarkFilter;
        const matchesStatus = statusFilter === "all" || run.runStatus === statusFilter;
        const matchesPrompt = promptVersionFilter === "all" || run.promptVersion === promptVersionFilter;

        let matchesDate = true;
        if (dateRange !== "all") {
          const createdAt = Date.parse(run.createdAt);
          const ageDays = (now - createdAt) / 86_400_000;
          matchesDate =
            dateRange === "7d"
              ? ageDays <= 7
              : dateRange === "30d"
                ? ageDays <= 30
                : ageDays <= 90;
        }

        return (
          matchesQuery &&
          matchesDataset &&
          matchesModel &&
          matchesBenchmark &&
          matchesStatus &&
          matchesPrompt &&
          matchesDate
        );
      })
      .sort((left, right) => {
        if (sortBy === "createdAt") {
          return Date.parse(right.createdAt) - Date.parse(left.createdAt);
        }
        if (sortBy === "latencyAvgMs") {
          return left.latencyAvgMs - right.latencyAvgMs;
        }
        return right[sortBy] - left[sortBy];
      });
  }, [
    benchmarkFilter,
    data.runs,
    datasetFilter,
    dateRange,
    modelFilter,
    promptVersionFilter,
    runSearch,
    sortBy,
    statusFilter,
  ]);

  useEffect(() => {
    if (!activeRunId || !filteredRuns.some((run) => run.id === activeRunId)) {
      setActiveRunId(filteredRuns[0]?.id ?? null);
    }
  }, [activeRunId, filteredRuns]);

  const activeRun = useMemo(
    () => filteredRuns.find((run) => run.id === activeRunId) ?? filteredRuns[0] ?? null,
    [activeRunId, filteredRuns],
  );

  const caseFailureOptions = useMemo(
    () =>
      Array.from(new Set((activeRun?.cases ?? []).map((caseItem) => caseItem.errorCategory)))
        .filter((value) => value !== "None")
        .sort(),
    [activeRun],
  );

  const caseDatabaseOptions = useMemo(
    () => Array.from(new Set((activeRun?.cases ?? []).map((caseItem) => caseItem.databaseId))).sort(),
    [activeRun],
  );

  const filteredCases = useMemo(() => {
    if (!activeRun) {
      return [];
    }

    const query = caseSearch.trim().toLowerCase();
    const sqlQuery = sqlSearch.trim().toLowerCase();

    return activeRun.cases.filter((caseItem) => {
      const matchesCaseQuery =
        query.length === 0 ||
        caseItem.exampleId.toLowerCase().includes(query) ||
        caseItem.question.toLowerCase().includes(query) ||
        caseItem.finalAnswer.toLowerCase().includes(query);
      const matchesSql =
        sqlQuery.length === 0 ||
        caseItem.agentGeneratedSql?.toLowerCase().includes(sqlQuery) ||
        caseItem.groundTruthSql?.toLowerCase().includes(sqlQuery);
      const matchesFailure = failureFilter === "all" || caseItem.errorCategory === failureFilter;
      const matchesDatabase = databaseFilter === "all" || caseItem.databaseId === databaseFilter;
      const matchesAnnotation =
        annotationFilter === "all" || caseItem.annotationStatus === annotationFilter;
      const matchesFailedOnly = !failedOnly || caseItem.executionResult === "Failed";

      return (
        matchesCaseQuery &&
        matchesSql &&
        matchesFailure &&
        matchesDatabase &&
        matchesAnnotation &&
        matchesFailedOnly
      );
    });
  }, [activeRun, annotationFilter, caseSearch, databaseFilter, failedOnly, failureFilter, sqlSearch]);

  useEffect(() => {
    if (!activeCaseId || !filteredCases.some((caseItem) => caseItem.id === activeCaseId)) {
      setActiveCaseId(filteredCases[0]?.id ?? null);
    }
  }, [activeCaseId, filteredCases]);

  const activeCase = useMemo(
    () => filteredCases.find((caseItem) => caseItem.id === activeCaseId) ?? filteredCases[0] ?? null,
    [activeCaseId, filteredCases],
  );

  const comparisonRuns = useMemo(
    () => filteredRuns.filter((run) => selectedRunIds.includes(run.id)).slice(0, 3),
    [filteredRuns, selectedRunIds],
  );

  const comparisonDelta = useMemo(() => {
    if (comparisonRuns.length < 2) {
      return null;
    }

    const [baseline, candidate] = comparisonRuns;
    const baselineMap = new Map(baseline.cases.map((caseItem) => [caseItem.comparisonKey, caseItem]));
    const candidateMap = new Map(candidate.cases.map((caseItem) => [caseItem.comparisonKey, caseItem]));
    const keys = Array.from(new Set([...baselineMap.keys(), ...candidateMap.keys()]));
    const rows = keys
      .map((key) => {
        const left = baselineMap.get(key) ?? null;
        const right = candidateMap.get(key) ?? null;
        if (!left || !right) {
          return null;
        }

        const improved = left.executionResult === "Failed" && right.executionResult === "Passed";
        const regressed = left.executionResult === "Passed" && right.executionResult === "Failed";

        return {
          key,
          question: right.question,
          databaseId: right.databaseId,
          left,
          right,
          improved,
          regressed,
          latencyDelta: right.latencyMs - left.latencyMs,
          toolDelta: right.toolCallsUsed.length - left.toolCallsUsed.length,
        };
      })
      .filter((row): row is NonNullable<typeof row> => row !== null);

    return {
      baseline,
      candidate,
      improvements: rows.filter((row) => row.improved).length,
      regressions: rows.filter((row) => row.regressed).length,
      changedSql: rows.filter((row) => row.left.agentGeneratedSql !== row.right.agentGeneratedSql).length,
      rows: rows
        .filter((row) => row.improved || row.regressed || row.left.agentGeneratedSql !== row.right.agentGeneratedSql)
        .slice(0, 12),
    };
  }, [comparisonRuns]);

  if (data.runs.length === 0) {
    return (
      <section className="rounded-[28px] border border-dashed border-gray-200 bg-white p-8 text-center shadow-sm">
        <h1 className="text-xl font-semibold text-gray-900">No evaluation runs yet</h1>
        <p className="mt-2 text-sm text-gray-500">
          Once traces arrive for this project, this dashboard will organize them into benchmark-style evaluation runs.
        </p>
      </section>
    );
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 xl:grid-cols-4">
        <SummaryCard label="Total runs" value={data.summary.totalRuns.toLocaleString()} detail={data.projectName} />
        <SummaryCard label="Best EM score" value={formatPercent(data.summary.bestEmScore)} detail="Highest exact match run" />
        <SummaryCard
          label="Best execution accuracy"
          value={formatPercent(data.summary.bestExecutionAccuracy)}
          detail="Top execution-grade run"
        />
        <SummaryCard label="Latest run" value={data.summary.latestRun ?? "—"} detail="Most recently created evaluation" />
        <SummaryCard label="Average cost" value={formatCurrency(data.summary.averageCost)} detail="Per evaluation run" />
        <SummaryCard
          label="Average latency"
          value={formatMs(data.summary.averageLatencyMs)}
          detail="Across all run summaries"
        />
        <SummaryCard
          label="Failure rate trend"
          value={data.summary.failureRateTrend.length > 0 ? "Recent run trend" : "No trend"}
          detail="Latest benchmark failure ratios"
          trend={data.summary.failureRateTrend}
        />
        <SummaryCard
          label="Most common failure"
          value={data.summary.mostCommonFailureType}
          detail="Across failed benchmark cases"
        />
      </section>

      <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
        <div className="flex flex-col gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h1 className="text-xl font-semibold text-gray-900">Experiments / Evaluation Runs</h1>
              <p className="mt-1 text-sm text-gray-600">
                Compare benchmark runs, inspect regressions, and drill into every evaluated example.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={selectedRunIds.length < 2}
                onClick={() => {
                  document.getElementById("run-comparison")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                }}
              >
                <GitCompare className="mr-2 h-4 w-4" />
                Compare Runs
              </Button>
              <ExportButton filename={`${data.projectId}-evaluation-runs.json`} payload={filteredRuns} />
              <Button asChild size="sm">
                <Link href={`/dashboard/projects/${data.projectId}/playgrounds`}>
                  <Play className="mr-2 h-4 w-4" />
                  Re-run Evaluation
                </Link>
              </Button>
            </div>
          </div>

          <div className="grid gap-3 xl:grid-cols-[minmax(0,1.3fr)_repeat(6,minmax(0,1fr))]">
            <div className="relative">
              <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <input
                value={runSearch}
                onChange={(event) => setRunSearch(event.target.value)}
                placeholder="Search runs, datasets, models"
                className="h-11 w-full rounded-2xl border border-gray-200 bg-white pl-10 pr-4 text-sm text-gray-700 outline-none transition focus:border-violet-300"
              />
            </div>
            <select
              value={datasetFilter}
              onChange={(event) => setDatasetFilter(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All datasets</option>
              {data.filterOptions.datasets.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              value={modelFilter}
              onChange={(event) => setModelFilter(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All models</option>
              {data.filterOptions.models.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              value={benchmarkFilter}
              onChange={(event) => setBenchmarkFilter(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All benchmarks</option>
              {data.filterOptions.benchmarks.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All statuses</option>
              <option value="running">Running</option>
              <option value="completed">Completed</option>
              <option value="reviewed">Reviewed</option>
              <option value="failed">Failed</option>
            </select>
            <select
              value={dateRange}
              onChange={(event) => setDateRange(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All dates</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
            </select>
            <select
              value={promptVersionFilter}
              onChange={(event) => setPromptVersionFilter(event.target.value)}
              className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
            >
              <option value="all">All prompt versions</option>
              {data.filterOptions.promptVersions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() =>
                setSortBy((current) =>
                  current === "createdAt"
                    ? "exactMatch"
                    : current === "exactMatch"
                      ? "executionAccuracy"
                      : current === "executionAccuracy"
                        ? "latencyAvgMs"
                        : "createdAt",
                )
              }
              className="inline-flex h-11 items-center justify-center gap-2 rounded-2xl border border-gray-200 bg-white px-4 text-sm font-medium text-gray-700 transition hover:bg-gray-50"
            >
              <ArrowUpDown className="h-4 w-4" />
              Sort: {sortBy === "createdAt" ? "Created date" : sortBy === "latencyAvgMs" ? "Latency" : sortBy === "exactMatch" ? "EM" : "Execution"}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-sm text-gray-500">
            <Badge className="rounded-full bg-violet-100 text-violet-700">{selectedRunIds.length} runs selected</Badge>
            <span>Select multiple runs to unlock comparison and delta analysis.</span>
          </div>
        </div>
      </section>

      <section className="overflow-hidden rounded-[28px] border border-gray-200 bg-white shadow-sm">
        <div className="overflow-x-auto">
          <table className="min-w-[2200px] w-full border-separate border-spacing-0 text-sm">
            <thead className="bg-[#fbfbfd]">
              <tr>
                <th className="border-b border-gray-200 px-4 py-4 text-left" />
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Run Name</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Dataset Name</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Benchmark</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Model Used</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Agent Version</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Prompt Version</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Evaluation Strategy</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Total</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Passed</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Failed</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Execution Accuracy</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">EM</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Soft Match / F1</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Latency Avg</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Cost</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Created By</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Created At</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Run Status</th>
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredRuns.map((run) => {
                const isSelected = selectedRunIds.includes(run.id);
                const isActive = activeRun?.id === run.id;

                return (
                  <tr
                    key={run.id}
                    className={cn(
                      "cursor-pointer transition-colors hover:bg-[#fafafe]",
                      isActive ? "bg-violet-50/60" : "",
                    )}
                    onClick={() => setActiveRunId(run.id)}
                  >
                    <td className="border-b border-gray-100 px-4 py-4" onClick={(event) => event.stopPropagation()}>
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() =>
                          setSelectedRunIds((current) =>
                            current.includes(run.id)
                              ? current.filter((id) => id !== run.id)
                              : [...current, run.id],
                          )
                        }
                        className="h-4 w-4 rounded border-gray-300 text-violet-600 focus:ring-violet-500"
                      />
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <div className="max-w-[220px]">
                        <p className="truncate font-medium text-gray-900" title={run.runName}>
                          {run.runName}
                        </p>
                        <p className="mt-1 text-xs text-gray-500">{run.reviewerStatus}</p>
                      </div>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{run.datasetName}</td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <Badge className="rounded-full bg-slate-100 text-slate-700">{run.benchmarkType}</Badge>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{run.modelUsed}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{run.agentVersion}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{run.promptVersion}</td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <div className="max-w-[180px] truncate text-gray-700" title={run.evaluationStrategy}>
                        {run.evaluationStrategy}
                      </div>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{run.totalExamples}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-emerald-700">{run.passed}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-rose-700">{run.failed}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{formatPercent(run.executionAccuracy)}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{formatPercent(run.exactMatch)}</td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-700">{formatPercent(run.softMatchF1)}</td>
                    <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-700">{formatMs(run.latencyAvgMs)}</td>
                    <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-700">{formatCurrency(run.costUsd)}</td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <div className="flex max-w-[200px] items-center gap-3">
                        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">
                          {run.createdBy.name.charAt(0).toUpperCase()}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-gray-900" title={run.createdBy.name}>
                            {run.createdBy.name}
                          </p>
                          <p className="truncate text-xs text-gray-500" title={run.createdBy.email}>
                            {run.createdBy.email}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-600">{formatTimestamp(run.createdAt)}</td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <Badge className={getRunStatusClass(run.runStatus)}>{run.runStatus}</Badge>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4" onClick={(event) => event.stopPropagation()}>
                      <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" onClick={() => setActiveRunId(run.id)}>
                          View Run Details
                        </Button>
                        <ExportButton filename={`${run.id}.json`} payload={run} />
                        <Button asChild variant="outline" size="sm">
                          <Link href={`/dashboard/projects/${data.projectId}/playgrounds`}>
                            <Play className="mr-2 h-4 w-4" />
                            Re-run
                          </Link>
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {comparisonDelta ? (
        <section id="run-comparison" className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-semibold text-gray-900">Run comparison</h2>
              <p className="mt-1 text-sm text-gray-600">
                Comparing {comparisonDelta.baseline.runName} against {comparisonDelta.candidate.runName}.
              </p>
            </div>
            <Badge className="rounded-full bg-violet-100 text-violet-700">
              <GitCompare className="mr-2 h-3.5 w-3.5" />
              {comparisonRuns.length} runs selected
            </Badge>
          </div>

          <div className="mt-4 grid gap-4 xl:grid-cols-2">
            <div className="rounded-[24px] border border-gray-200 bg-[#fafafe] p-4">
              <p className="text-sm font-semibold text-gray-900">Side-by-side metrics</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                {comparisonRuns.map((run) => (
                  <div key={run.id} className="space-y-3 rounded-2xl border border-gray-200 bg-white p-4">
                    <p className="text-sm font-semibold text-gray-900">{run.runName}</p>
                    <MetricDeltaCell label="Execution accuracy" run={run} formatter={(item) => formatPercent(item.executionAccuracy)} />
                    <MetricDeltaCell label="Exact match" run={run} formatter={(item) => formatPercent(item.exactMatch)} />
                    <MetricDeltaCell label="Soft match / F1" run={run} formatter={(item) => formatPercent(item.softMatchF1)} />
                    <MetricDeltaCell label="Latency avg" run={run} formatter={(item) => formatMs(item.latencyAvgMs)} />
                    <MetricDeltaCell label="Tool success" run={run} formatter={(item) => formatPercent(item.toolCallSuccessRate)} />
                    <MetricDeltaCell label="Trace coverage" run={run} formatter={(item) => formatPercent(item.traceCoverage)} />
                  </div>
                ))}
              </div>
            </div>

            <div className="rounded-[24px] border border-gray-200 bg-[#fafafe] p-4">
              <p className="text-sm font-semibold text-gray-900">Improvement vs regression analysis</p>
              <div className="mt-4 grid gap-3 sm:grid-cols-3">
                <SummaryCard label="Improvements" value={comparisonDelta.improvements.toString()} detail="Failed to passed" />
                <SummaryCard label="Regressions" value={comparisonDelta.regressions.toString()} detail="Passed to failed" />
                <SummaryCard label="Changed SQL outputs" value={comparisonDelta.changedSql.toString()} detail="Shared benchmark cases" />
              </div>
            </div>
          </div>

          <div className="mt-5 overflow-hidden rounded-[24px] border border-gray-200">
            <div className="overflow-x-auto">
              <table className="min-w-[1200px] w-full text-sm">
                <thead className="bg-[#fbfbfd] text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  <tr>
                    <th className="border-b border-gray-200 px-4 py-3">Example</th>
                    <th className="border-b border-gray-200 px-4 py-3">Database</th>
                    <th className="border-b border-gray-200 px-4 py-3">{comparisonDelta.baseline.runName}</th>
                    <th className="border-b border-gray-200 px-4 py-3">{comparisonDelta.candidate.runName}</th>
                    <th className="border-b border-gray-200 px-4 py-3">Delta</th>
                    <th className="border-b border-gray-200 px-4 py-3">Latency Delta</th>
                    <th className="border-b border-gray-200 px-4 py-3">Tool Delta</th>
                  </tr>
                </thead>
                <tbody>
                  {comparisonDelta.rows.map((row) => (
                    <tr key={row.key} className="border-b border-gray-100 last:border-0">
                      <td className="px-4 py-3">
                        <div className="max-w-[320px]">
                          <p className="font-medium text-gray-900">{row.left.exampleId}</p>
                          <p className="mt-1 truncate text-xs text-gray-500" title={row.question}>
                            {row.question}
                          </p>
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-700">{row.databaseId}</td>
                      <td className="px-4 py-3"><Badge className={getCaseStatusClass(row.left.executionResult)}>{row.left.executionResult}</Badge></td>
                      <td className="px-4 py-3"><Badge className={getCaseStatusClass(row.right.executionResult)}>{row.right.executionResult}</Badge></td>
                      <td className="px-4 py-3">
                        <Badge className={row.improved ? "rounded-full bg-emerald-100 text-emerald-700" : "rounded-full bg-rose-100 text-rose-700"}>
                          {row.improved ? "Improved" : row.regressed ? "Regressed" : "Changed output"}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-gray-700">{formatDeltaMs(row.latencyDelta)}</td>
                      <td className="px-4 py-3 text-gray-700">{row.toolDelta >= 0 ? "+" : ""}{row.toolDelta}</td>
                    </tr>
                  ))}
                  {comparisonDelta.rows.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="px-4 py-8 text-center text-sm text-gray-500">
                        No per-case deltas were detected across the shared benchmark slice.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </div>
        </section>
      ) : null}

      {activeRun ? (
        <section className="space-y-5">
          <div className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-semibold text-gray-900">{activeRun.runName}</h2>
                  <Badge className={getRunStatusClass(activeRun.runStatus)}>{activeRun.runStatus}</Badge>
                  <Badge className="rounded-full bg-slate-100 text-slate-700">{activeRun.benchmarkType}</Badge>
                </div>
                <p className="mt-2 text-sm text-gray-600">
                  {activeRun.datasetName} · {activeRun.modelUsed} · {activeRun.evaluationStrategy}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <ExportButton filename={`${activeRun.id}-cases.json`} payload={activeRun.cases} />
                <Button asChild variant="outline" size="sm">
                  <Link href={`/dashboard/projects/${data.projectId}/playgrounds`}>
                    <Play className="mr-2 h-4 w-4" />
                    Re-run Evaluation
                  </Link>
                </Button>
              </div>
            </div>

            <div className="mt-5 grid gap-4 xl:grid-cols-6">
              <SummaryCard label="Execution accuracy" value={formatPercent(activeRun.executionAccuracy)} detail={getDifficultyScale(activeRun.executionAccuracy)} />
              <SummaryCard label="Exact match" value={formatPercent(activeRun.exactMatch)} detail="Golden-answer alignment" />
              <SummaryCard label="Soft match / F1" value={formatPercent(activeRun.softMatchF1)} detail="Partial scoring" />
              <SummaryCard label="Latency avg" value={formatMs(activeRun.latencyAvgMs)} detail="Average case latency" />
              <SummaryCard label="Tool success" value={formatPercent(activeRun.toolCallSuccessRate)} detail="Tool calls without failure" />
              <SummaryCard label="SQL validity" value={formatPercent(activeRun.sqlValidityScore)} detail="Predicted SQL validity" />
            </div>

            <div className="mt-5 grid gap-4 xl:grid-cols-4">
              <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Trace coverage</p>
                <p className="mt-2 text-lg font-semibold text-gray-900">{formatPercent(activeRun.traceCoverage)}</p>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Schema linking score</p>
                <p className="mt-2 text-lg font-semibold text-gray-900">{formatPercent(activeRun.schemaLinkingScore)}</p>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Hallucination score</p>
                <p className="mt-2 text-lg font-semibold text-gray-900">{formatPercent(activeRun.hallucinationScore)}</p>
              </div>
              <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-gray-500">Reviewer status</p>
                <p className="mt-2 text-lg font-semibold text-gray-900">{activeRun.reviewerStatus}</p>
              </div>
            </div>
          </div>

          <div className="grid gap-5 xl:grid-cols-[minmax(0,1.45fr)_420px]">
            <div className="space-y-4">
              <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="text-lg font-semibold text-gray-900">Case-by-case results</h3>
                    <p className="mt-1 text-sm text-gray-600">
                      Inspect benchmark cases one by one, filter failures, and debug generated outputs.
                    </p>
                  </div>
                  <Badge className="rounded-full bg-violet-100 text-violet-700">
                    {filteredCases.length} / {activeRun.cases.length} cases
                  </Badge>
                </div>

                <div className="mt-4 grid gap-3 xl:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_repeat(4,minmax(0,0.8fr))]">
                  <div className="relative">
                    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                    <input
                      value={caseSearch}
                      onChange={(event) => setCaseSearch(event.target.value)}
                      placeholder="Search by question text or example id"
                      className="h-11 w-full rounded-2xl border border-gray-200 bg-white pl-10 pr-4 text-sm text-gray-700 outline-none transition focus:border-violet-300"
                    />
                  </div>
                  <input
                    value={sqlSearch}
                    onChange={(event) => setSqlSearch(event.target.value)}
                    placeholder="Search SQL pattern"
                    className="h-11 rounded-2xl border border-gray-200 bg-white px-4 text-sm text-gray-700 outline-none transition focus:border-violet-300"
                  />
                  <select
                    value={databaseFilter}
                    onChange={(event) => setDatabaseFilter(event.target.value)}
                    className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
                  >
                    <option value="all">All databases</option>
                    {caseDatabaseOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <select
                    value={failureFilter}
                    onChange={(event) => setFailureFilter(event.target.value)}
                    className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
                  >
                    <option value="all">All failures</option>
                    {caseFailureOptions.map((option) => (
                      <option key={option} value={option}>
                        {option}
                      </option>
                    ))}
                  </select>
                  <select
                    value={annotationFilter}
                    onChange={(event) => setAnnotationFilter(event.target.value)}
                    className="h-11 rounded-2xl border border-gray-200 bg-white px-3 text-sm text-gray-700 outline-none focus:border-violet-300"
                  >
                    <option value="all">All review states</option>
                    <option value="Pending">Pending</option>
                    <option value="Reviewed">Reviewed</option>
                    <option value="Overridden">Overridden</option>
                  </select>
                  <button
                    type="button"
                    onClick={() => setFailedOnly((current) => !current)}
                    className={cn(
                      "inline-flex h-11 items-center justify-center rounded-2xl border px-4 text-sm font-medium transition",
                      failedOnly
                        ? "border-violet-200 bg-violet-50 text-violet-700"
                        : "border-gray-200 bg-white text-gray-700 hover:bg-gray-50",
                    )}
                  >
                    Failed cases only
                  </button>
                </div>
              </section>

              <section className="overflow-hidden rounded-[28px] border border-gray-200 bg-white shadow-sm">
                <div className="overflow-x-auto">
                  <table className="min-w-[1700px] w-full text-sm">
                    <thead className="bg-[#fbfbfd] text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                      <tr>
                        <th className="border-b border-gray-200 px-4 py-3">Example ID</th>
                        <th className="border-b border-gray-200 px-4 py-3">Database ID</th>
                        <th className="border-b border-gray-200 px-4 py-3">Original Question</th>
                        <th className="border-b border-gray-200 px-4 py-3">Ground Truth SQL</th>
                        <th className="border-b border-gray-200 px-4 py-3">Agent Generated SQL</th>
                        <th className="border-b border-gray-200 px-4 py-3">Execution</th>
                        <th className="border-b border-gray-200 px-4 py-3">Exact Match</th>
                        <th className="border-b border-gray-200 px-4 py-3">Soft Match</th>
                        <th className="border-b border-gray-200 px-4 py-3">SQL Validity</th>
                        <th className="border-b border-gray-200 px-4 py-3">Failure Type</th>
                        <th className="border-b border-gray-200 px-4 py-3">Tool Calls</th>
                        <th className="border-b border-gray-200 px-4 py-3">Latency</th>
                        <th className="border-b border-gray-200 px-4 py-3">Cost</th>
                        <th className="border-b border-gray-200 px-4 py-3">Annotation</th>
                        <th className="border-b border-gray-200 px-4 py-3">Trace</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCases.map((caseItem) => (
                        <tr
                          key={caseItem.id}
                          className={cn(
                            "cursor-pointer border-b border-gray-100 transition-colors hover:bg-[#fafafe]",
                            activeCase?.id === caseItem.id ? "bg-violet-50/60" : "",
                          )}
                          onClick={() => setActiveCaseId(caseItem.id)}
                        >
                          <td className="px-4 py-3 font-medium text-gray-900">{caseItem.exampleId}</td>
                          <td className="px-4 py-3 text-gray-700">{caseItem.databaseId}</td>
                          <td className="px-4 py-3">
                            <div className="max-w-[320px] truncate text-gray-800" title={caseItem.question}>
                              {caseItem.question}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <code className="block max-w-[280px] truncate rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">
                              {caseItem.groundTruthSql ?? "Not available"}
                            </code>
                          </td>
                          <td className="px-4 py-3">
                            <code className="block max-w-[280px] truncate rounded-lg bg-gray-50 px-3 py-2 font-mono text-xs text-gray-700">
                              {caseItem.agentGeneratedSql ?? "Not available"}
                            </code>
                          </td>
                          <td className="px-4 py-3"><Badge className={getCaseStatusClass(caseItem.executionResult)}>{caseItem.executionResult}</Badge></td>
                          <td className="px-4 py-3"><Badge className={getCaseStatusClass(caseItem.exactMatchResult)}>{caseItem.exactMatchResult}</Badge></td>
                          <td className="px-4 py-3 text-gray-700">{formatPercent(caseItem.softMatchScore)}</td>
                          <td className="px-4 py-3 text-gray-700">{caseItem.sqlValidity}</td>
                          <td className="px-4 py-3"><Badge className={getFailureClass(caseItem.errorCategory)}>{caseItem.errorCategory}</Badge></td>
                          <td className="px-4 py-3 text-gray-700">{caseItem.toolCallsUsed.length}</td>
                          <td className="px-4 py-3 text-gray-700">{formatMs(caseItem.latencyMs)}</td>
                          <td className="px-4 py-3 text-gray-700">{formatCurrency(caseItem.costUsd)}</td>
                          <td className="px-4 py-3 text-gray-700">{caseItem.annotationStatus}</td>
                          <td className="px-4 py-3">
                            <Button asChild variant="outline" size="sm">
                              <Link href={caseItem.traceLink}>
                                <SquareArrowOutUpRight className="mr-2 h-4 w-4" />
                                Trace
                              </Link>
                            </Button>
                          </td>
                        </tr>
                      ))}
                      {filteredCases.length === 0 ? (
                        <tr>
                          <td colSpan={15} className="px-4 py-10 text-center text-sm text-gray-500">
                            No benchmark cases match the current filters.
                          </td>
                        </tr>
                      ) : null}
                    </tbody>
                  </table>
                </div>
              </section>
            </div>

            <aside className="space-y-4 xl:sticky xl:top-6 xl:self-start">
              {activeCase ? (
                <>
                  <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-lg font-semibold text-gray-900">{activeCase.exampleId}</h3>
                      <Badge className={getCaseStatusClass(activeCase.executionResult)}>{activeCase.executionResult}</Badge>
                      <Badge className={getFailureClass(activeCase.errorCategory)}>{activeCase.errorCategory}</Badge>
                    </div>
                    <p className="mt-3 text-sm leading-6 text-gray-700">{activeCase.question}</p>

                    <div className="mt-4 grid gap-3 sm:grid-cols-2">
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Latency</p>
                        <p className="mt-1 text-sm font-semibold text-gray-900">{formatMs(activeCase.latencyMs)}</p>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Cost</p>
                        <p className="mt-1 text-sm font-semibold text-gray-900">{formatCurrency(activeCase.costUsd)}</p>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Soft match</p>
                        <p className="mt-1 text-sm font-semibold text-gray-900">{formatPercent(activeCase.softMatchScore)}</p>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Retry attempts</p>
                        <p className="mt-1 text-sm font-semibold text-gray-900">{activeCase.retryAttempts}</p>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
                    <h4 className="text-sm font-semibold uppercase tracking-[0.18em] text-gray-500">SQL comparison</h4>
                    <div className="mt-4 space-y-4">
                      <SqlDiffBlock
                        label="Ground Truth SQL"
                        value={activeCase.groundTruthSql}
                        comparedTo={activeCase.agentGeneratedSql}
                        accent="emerald"
                      />
                      <SqlDiffBlock
                        label="Predicted SQL"
                        value={activeCase.agentGeneratedSql}
                        comparedTo={activeCase.groundTruthSql}
                        accent="violet"
                      />
                    </div>
                  </section>

                  <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
                    <h4 className="text-sm font-semibold uppercase tracking-[0.18em] text-gray-500">Failure analysis</h4>
                    <div className="mt-4 space-y-3">
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Failure category</p>
                        <p className="mt-2 text-sm font-semibold text-gray-900">{activeCase.errorCategory}</p>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Reviewer notes</p>
                        <p className="mt-2 text-sm leading-6 text-gray-700">{activeCase.reviewerNotes}</p>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Span breakdown</p>
                        <div className="mt-3 grid grid-cols-2 gap-2 text-sm text-gray-700">
                          <span>Total: {activeCase.spanBreakdown.total}</span>
                          <span>Tools: {activeCase.spanBreakdown.tool}</span>
                          <span>Retriever: {activeCase.spanBreakdown.retriever}</span>
                          <span>LLM: {activeCase.spanBreakdown.llm}</span>
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="rounded-[28px] border border-gray-200 bg-white p-5 shadow-sm">
                    <h4 className="text-sm font-semibold uppercase tracking-[0.18em] text-gray-500">Tooling and output</h4>
                    <div className="mt-4 space-y-4">
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Tool calls used</p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {activeCase.toolCallsUsed.length > 0 ? (
                            activeCase.toolCallsUsed.map((tool) => (
                              <Badge key={tool} className="rounded-full bg-gray-100 text-gray-700">
                                {tool}
                              </Badge>
                            ))
                          ) : (
                            <span className="text-sm text-gray-500">No tool calls captured.</span>
                          )}
                        </div>
                      </div>
                      <div className="rounded-2xl border border-gray-200 bg-[#fafafe] p-4">
                        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">Final answer</p>
                        <p className="mt-3 whitespace-pre-wrap break-words text-sm leading-6 text-gray-700">
                          {truncateText(activeCase.finalAnswer, 1200)}
                        </p>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button asChild variant="outline" size="sm">
                          <Link href={activeCase.traceLink}>
                            <SquareArrowOutUpRight className="mr-2 h-4 w-4" />
                            Open Trace
                          </Link>
                        </Button>
                        <ExportButton filename={`${activeCase.exampleId}.json`} payload={activeCase} />
                      </div>
                    </div>
                  </section>
                </>
              ) : (
                <section className="rounded-[28px] border border-dashed border-gray-200 bg-white p-8 text-center shadow-sm">
                  <h3 className="text-lg font-semibold text-gray-900">Select a benchmark case</h3>
                  <p className="mt-2 text-sm text-gray-500">
                    Clicking a case opens SQL comparison, failure analysis, tool usage, and trace links here.
                  </p>
                </section>
              )}
            </aside>
          </div>
        </section>
      ) : null}
    </div>
  );
}
