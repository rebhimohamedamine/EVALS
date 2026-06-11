"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  ChevronDown,
  CircleDot,
  Clock3,
  FlaskConical,
  GitCompareArrows,
  GitCommitHorizontal,
  Minus,
  ShieldCheck,
  ShieldX,
} from "lucide-react";

import { cn } from "@/lib/utils";
import type {
  ExperimentCase,
  ExperimentCaseComparison,
  ExperimentRunStatus,
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
} from "@/types/repository-experiments";

type WorkspaceTab = "experiments" | "compare";
type CaseFilter = "all" | ExperimentCaseComparison["status"];

const statusStyles: Record<ExperimentRunStatus, string> = {
  queued: "bg-gray-100 text-gray-700",
  running: "bg-blue-50 text-blue-700",
  completed: "bg-emerald-50 text-emerald-700",
  failed: "bg-red-50 text-red-700",
  cancelled: "bg-amber-50 text-amber-700",
};

const caseStyles: Record<ExperimentCaseComparison["status"], string> = {
  improved: "bg-emerald-50 text-emerald-700",
  regressed: "bg-red-50 text-red-700",
  unchanged: "bg-gray-100 text-gray-700",
  missing: "bg-amber-50 text-amber-700",
};

function formatDate(value: string | null) {
  if (!value) return "Not completed";
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function formatMetric(value: number | null | undefined, metric?: string) {
  if (value === null || value === undefined || Number.isNaN(value)) return "—";
  if (metric?.toLowerCase().includes("rate")) {
    return `${(value * 100).toFixed(1)}%`;
  }
  if (metric?.toLowerCase().includes("cost")) return `$${value.toFixed(4)}`;
  if (metric?.toLowerCase().includes("latency")) return `${value.toFixed(0)} ms`;
  if (Number.isInteger(value)) return value.toLocaleString();
  return value.toFixed(2);
}

function formatDelta(value: number | null, metric?: string) {
  if (value === null) return "—";
  const prefix = value > 0 ? "+" : "";
  return `${prefix}${formatMetric(value, metric)}`;
}

function displayValue(value: unknown) {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "string") return value;
  return JSON.stringify(value, null, 2);
}

function shortSha(value: string) {
  return value.slice(0, 8);
}

function StatusBadge({ status }: { status: ExperimentRunStatus }) {
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md px-2 py-1 text-xs font-medium capitalize",
        statusStyles[status],
      )}
    >
      {status === "running" && (
        <CircleDot className="mr-1.5 h-3 w-3 animate-pulse" />
      )}
      {status}
    </span>
  );
}

function MetricDirection({ value }: { value: number | null }) {
  if (value === null || value === 0) {
    return <Minus className="h-3.5 w-3.5 text-gray-400" />;
  }
  return value > 0 ? (
    <ArrowUp className="h-3.5 w-3.5 text-red-500" />
  ) : (
    <ArrowDown className="h-3.5 w-3.5 text-emerald-600" />
  );
}

function CasePanel({
  title,
  subtitle,
  item,
}: {
  title: string;
  subtitle: string;
  item?: ExperimentCase;
}) {
  return (
    <article className="min-w-0 border-t border-gray-200 lg:border-t-0 lg:border-l first:border-l-0">
      <header className="border-b border-gray-200 px-5 py-4">
        <p className="text-sm font-semibold text-gray-950">{title}</p>
        <p className="mt-1 font-mono text-xs text-gray-500">{subtitle}</p>
      </header>

      <div className="grid grid-cols-2 border-b border-gray-200 bg-gray-50/70">
        <div className="border-r border-gray-200 px-4 py-3">
          <p className="text-[11px] font-semibold uppercase text-gray-500">
            Score
          </p>
          <p className="mt-1 text-sm font-semibold text-gray-900">
            {formatMetric(item?.score)}
          </p>
        </div>
        <div className="px-4 py-3">
          <p className="text-[11px] font-semibold uppercase text-gray-500">
            Result
          </p>
          <p
            className={cn(
              "mt-1 text-sm font-semibold",
              item?.passed ? "text-emerald-700" : "text-red-600",
            )}
          >
            {item?.passed === undefined
              ? "Unavailable"
              : item.passed
                ? "Passed"
                : "Failed"}
          </p>
        </div>
      </div>

      <div className="divide-y divide-gray-200">
        <section className="px-5 py-4">
          <p className="text-xs font-semibold uppercase text-gray-500">Input</p>
          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-6 text-gray-800">
            {displayValue(item?.input)}
          </pre>
        </section>
        <section className="px-5 py-4">
          <p className="text-xs font-semibold uppercase text-gray-500">
            Expected
          </p>
          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-6 text-gray-800">
            {displayValue(item?.expected)}
          </pre>
        </section>
        <section className="min-h-44 px-5 py-4">
          <p className="text-xs font-semibold uppercase text-gray-500">Output</p>
          <pre className="mt-2 whitespace-pre-wrap break-words font-sans text-sm leading-6 text-gray-800">
            {displayValue(item?.output)}
          </pre>
        </section>
        {(item?.error || item?.errorMessage) && (
          <section className="bg-red-50/60 px-5 py-4">
            <p className="text-xs font-semibold uppercase text-red-700">Error</p>
            <p className="mt-2 break-words text-sm leading-6 text-red-700">
              {item.error ?? item.errorMessage}
            </p>
          </section>
        )}
        <section className="grid grid-cols-2 gap-px bg-gray-200 sm:grid-cols-4">
          {[
            ["Latency", formatMetric(item?.latencyMs, "latency")],
            ["Prompt", formatMetric(item?.tokens?.prompt)],
            ["Completion", formatMetric(item?.tokens?.completion)],
            ["Total tokens", formatMetric(item?.tokens?.total)],
          ].map(([label, value]) => (
            <div key={label} className="bg-white px-4 py-3">
              <p className="text-[11px] font-semibold uppercase text-gray-500">
                {label}
              </p>
              <p className="mt-1 text-sm font-medium text-gray-900">{value}</p>
            </div>
          ))}
        </section>
        {item?.artifacts && Object.keys(item.artifacts).length > 0 && (
          <details className="group px-5 py-4">
            <summary className="flex cursor-pointer list-none items-center justify-between text-xs font-semibold uppercase text-gray-500">
              Artifacts
              <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
            </summary>
            <pre className="mt-3 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-gray-950 p-4 text-xs leading-5 text-gray-100">
              {JSON.stringify(item.artifacts, null, 2)}
            </pre>
          </details>
        )}
      </div>
    </article>
  );
}

function ExperimentCatalog({
  data,
  onCompare,
}: {
  data: ExperimentWorkspaceData;
  onCompare: (runId: string) => void;
}) {
  return (
    <div className="divide-y divide-gray-200 border-y border-gray-200">
      {data.experiments.map((experiment) => {
        const experimentRuns = data.runs.filter(
          (run) => run.experimentId === experiment.id,
        );
        const latestRun = experimentRuns[0];

        return (
          <section
            key={experiment.id}
            className="grid gap-5 px-5 py-6 hover:bg-gray-50/70 lg:grid-cols-[minmax(0,1.5fr)_minmax(220px,0.7fr)_auto]"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <FlaskConical className="h-4 w-4 text-violet-600" />
                <h2 className="truncate text-base font-semibold text-gray-950">
                  {experiment.name}
                </h2>
              </div>
              <p className="mt-2 text-sm text-gray-600">
                Dataset:{" "}
                <span className="font-medium text-gray-800">
                  {experiment.datasetName}
                </span>
              </p>
              <div className="mt-3 flex flex-wrap gap-2 text-xs text-gray-600">
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1">
                  {experiment.primaryMetric.name}
                </span>
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1">
                  {experiment.primaryMetric.direction === "lower_is_better"
                    ? "Lower is better"
                    : "Higher is better"}
                </span>
                <span className="rounded-md border border-gray-200 bg-white px-2 py-1">
                  {experimentRuns.length} run
                  {experimentRuns.length === 1 ? "" : "s"}
                </span>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold uppercase text-gray-500">
                Latest comparison
              </p>
              {latestRun ? (
                <>
                  <div className="mt-2 flex items-center gap-2">
                    <StatusBadge status={latestRun.status} />
                    {latestRun.comparison && (
                      <span className="text-xs capitalize text-gray-600">
                        {latestRun.comparison.winner} winner
                      </span>
                    )}
                  </div>
                  <p className="mt-2 text-xs text-gray-500">
                    {formatDate(latestRun.completedAt ?? latestRun.createdAt)}
                  </p>
                </>
              ) : (
                <p className="mt-2 text-sm text-gray-500">No runs yet</p>
              )}
            </div>

            <div className="flex items-center">
              <button
                type="button"
                disabled={!latestRun}
                onClick={() => latestRun && onCompare(latestRun.id)}
                className="inline-flex h-9 items-center gap-2 rounded-md border border-gray-200 bg-white px-3 text-sm font-medium text-gray-800 hover:bg-gray-100 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <GitCompareArrows className="h-4 w-4" />
                View comparison
              </button>
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ComparisonWorkspace({
  run,
  experimentName,
}: {
  run: RepositoryExperimentRun;
  experimentName: string;
}) {
  const [caseFilter, setCaseFilter] = useState<CaseFilter>("all");
  const [caseIndex, setCaseIndex] = useState(0);
  const cases = useMemo(() => {
    const allCases = run.caseComparisons ?? [];
    return caseFilter === "all"
      ? allCases
      : allCases.filter((item) => item.status === caseFilter);
  }, [caseFilter, run.caseComparisons]);
  const selectedCase = cases[Math.min(caseIndex, Math.max(cases.length - 1, 0))];
  const baseline = run.variants[0];
  const candidate = run.variants[1];
  const comparison = run.comparison;

  function changeFilter(value: CaseFilter) {
    setCaseFilter(value);
    setCaseIndex(0);
  }

  return (
    <div>
      <section className="border-b border-gray-200 px-5 py-5">
        <div className="flex flex-col justify-between gap-4 xl:flex-row xl:items-start">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="text-lg font-semibold text-gray-950">
                {experimentName}
              </h2>
              <StatusBadge status={run.status} />
              {comparison && (
                <span
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium capitalize",
                    comparison.valid
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-700",
                  )}
                >
                  {comparison.valid ? "Valid comparison" : "Inconclusive"}
                </span>
              )}
            </div>
            <p className="mt-2 text-sm text-gray-600">
              {run.datasetName} · {run.model ?? "Default model"} ·{" "}
              {run.execution.repetitions} repetition
              {run.execution.repetitions === 1 ? "" : "s"}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              Run {run.id} · {formatDate(run.completedAt ?? run.createdAt)}
            </p>
          </div>

          {comparison && (
            <div className="max-w-2xl border-l-2 border-gray-900 pl-4">
              <p className="text-xs font-semibold uppercase text-gray-500">
                Conclusion
              </p>
              <p className="mt-1 text-sm leading-6 text-gray-800">
                {comparison.conclusion}
              </p>
            </div>
          )}
        </div>
      </section>

      {run.errorMessage && (
        <div className="flex gap-3 border-b border-red-200 bg-red-50 px-5 py-4 text-sm text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {run.errorMessage}
        </div>
      )}

      {comparison ? (
        <>
          <section className="grid border-b border-gray-200 sm:grid-cols-2 xl:grid-cols-4">
            <div className="border-b border-gray-200 px-5 py-4 sm:border-r xl:border-b-0">
              <p className="text-xs font-semibold uppercase text-gray-500">
                Winner
              </p>
              <p className="mt-2 text-xl font-semibold capitalize text-gray-950">
                {comparison.winner}
              </p>
            </div>
            <div className="border-b border-gray-200 px-5 py-4 xl:border-b-0 xl:border-r">
              <p className="text-xs font-semibold uppercase text-gray-500">
                {comparison.primaryMetric.name} delta
              </p>
              <div className="mt-2 flex items-center gap-2">
                <MetricDirection value={comparison.primaryMetric.delta} />
                <p className="text-xl font-semibold text-gray-950">
                  {formatDelta(
                    comparison.primaryMetric.delta,
                    comparison.primaryMetric.name,
                  )}
                </p>
              </div>
            </div>
            <div className="border-b border-gray-200 px-5 py-4 sm:border-r xl:border-b-0">
              <p className="text-xs font-semibold uppercase text-gray-500">
                Case movement
              </p>
              <p className="mt-2 text-sm font-medium text-gray-900">
                <span className="text-emerald-700">
                  {comparison.summary.improved} improved
                </span>
                <span className="mx-2 text-gray-300">/</span>
                <span className="text-red-600">
                  {comparison.summary.regressed} regressed
                </span>
              </p>
            </div>
            <div className="px-5 py-4">
              <p className="text-xs font-semibold uppercase text-gray-500">
                Guardrails
              </p>
              <div className="mt-2 flex items-center gap-2">
                {comparison.guardrails.every((item) => item.passed) ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-600" />
                ) : (
                  <ShieldX className="h-5 w-5 text-red-600" />
                )}
                <p className="text-sm font-medium text-gray-900">
                  {comparison.guardrails.filter((item) => item.passed).length} of{" "}
                  {comparison.guardrails.length} passed
                </p>
              </div>
            </div>
          </section>

          <details className="group border-b border-gray-200">
            <summary className="flex cursor-pointer list-none items-center justify-between px-5 py-4">
              <span className="text-sm font-semibold text-gray-900">
                Aggregate metrics and guardrails
              </span>
              <ChevronDown className="h-4 w-4 text-gray-500 transition-transform group-open:rotate-180" />
            </summary>
            <div className="grid border-t border-gray-200 xl:grid-cols-2">
              <div className="overflow-x-auto border-b border-gray-200 xl:border-b-0 xl:border-r">
                <table className="w-full text-left text-sm">
                  <thead className="bg-gray-50 text-xs uppercase text-gray-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Metric</th>
                      <th className="px-5 py-3 font-semibold">Baseline</th>
                      <th className="px-5 py-3 font-semibold">Candidate</th>
                      <th className="px-5 py-3 font-semibold">Delta</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-200">
                    {comparison.metrics.map((metric) => (
                      <tr key={metric.metric}>
                        <td className="px-5 py-3 font-medium text-gray-900">
                          {metric.metric}
                        </td>
                        <td className="px-5 py-3 text-gray-600">
                          {formatMetric(metric.baseline, metric.metric)}
                        </td>
                        <td className="px-5 py-3 text-gray-600">
                          {formatMetric(metric.candidate, metric.metric)}
                        </td>
                        <td className="px-5 py-3 text-gray-900">
                          {formatDelta(metric.delta, metric.metric)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="divide-y divide-gray-200">
                {comparison.guardrails.map((guardrail) => (
                  <div
                    key={guardrail.metric}
                    className="flex items-start justify-between gap-4 px-5 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-gray-900">
                        {guardrail.metric}
                      </p>
                      <p className="mt-1 text-xs text-gray-500">
                        {guardrail.reason ??
                          `Threshold ${formatMetric(guardrail.threshold, guardrail.metric)}`}
                      </p>
                    </div>
                    {guardrail.passed ? (
                      <Check className="h-4 w-4 text-emerald-600" />
                    ) : (
                      <AlertCircle className="h-4 w-4 text-red-600" />
                    )}
                  </div>
                ))}
              </div>
            </div>
          </details>
        </>
      ) : (
        <div className="flex items-center gap-3 border-b border-gray-200 bg-gray-50 px-5 py-5">
          <Clock3 className="h-5 w-5 text-gray-500" />
          <p className="text-sm text-gray-700">
            This run has not produced a comparison yet. Variant progress and
            results will appear here when execution finishes.
          </p>
        </div>
      )}

      <section className="border-b border-gray-200 px-5 py-4">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex items-center gap-3">
            <p className="text-sm font-semibold text-gray-900">
              {cases.length === 0 ? 0 : caseIndex + 1} of {cases.length} cases
            </p>
            <div className="flex gap-1">
              <button
                type="button"
                aria-label="Previous case"
                disabled={caseIndex === 0 || cases.length === 0}
                onClick={() => setCaseIndex((value) => Math.max(0, value - 1))}
                className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-40"
              >
                <ArrowLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                aria-label="Next case"
                disabled={caseIndex >= cases.length - 1}
                onClick={() =>
                  setCaseIndex((value) =>
                    Math.min(cases.length - 1, value + 1),
                  )
                }
                className="flex h-8 w-8 items-center justify-center rounded-md border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-40"
              >
                <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
          <div className="flex flex-wrap gap-1">
            {(
              ["all", "improved", "regressed", "unchanged", "missing"] as const
            ).map((filter) => (
              <button
                key={filter}
                type="button"
                onClick={() => changeFilter(filter)}
                className={cn(
                  "rounded-md px-3 py-1.5 text-xs font-medium capitalize",
                  caseFilter === filter
                    ? "bg-gray-900 text-white"
                    : "text-gray-600 hover:bg-gray-100",
                )}
              >
                {filter}
              </button>
            ))}
          </div>
        </div>
      </section>

      {selectedCase ? (
        <>
          <section className="flex flex-col gap-3 border-b border-gray-200 bg-gray-50/70 px-5 py-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <div className="flex items-center gap-2">
                <span
                  className={cn(
                    "rounded-md px-2 py-1 text-xs font-medium capitalize",
                    caseStyles[selectedCase.status],
                  )}
                >
                  {selectedCase.status}
                </span>
                <span className="font-mono text-xs text-gray-500">
                  {selectedCase.caseId}
                </span>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-xs text-gray-600">
              <span>
                Score delta:{" "}
                <strong className="text-gray-900">
                  {formatDelta(selectedCase.scoreDelta)}
                </strong>
              </span>
              <span>
                Token delta:{" "}
                <strong className="text-gray-900">
                  {formatDelta(selectedCase.totalTokensDelta)}
                </strong>
              </span>
              <span>
                Latency delta:{" "}
                <strong className="text-gray-900">
                  {formatDelta(selectedCase.latencyDeltaMs, "latency")}
                </strong>
              </span>
            </div>
          </section>
          <div className="grid lg:grid-cols-2">
            <CasePanel
              title={baseline?.label ?? "Baseline"}
              subtitle={baseline ? shortSha(baseline.gitSha) : "No SHA"}
              item={selectedCase.baseline}
            />
            <CasePanel
              title={candidate?.label ?? "Candidate"}
              subtitle={candidate ? shortSha(candidate.gitSha) : "No SHA"}
              item={selectedCase.candidate}
            />
          </div>
        </>
      ) : (
        <div className="px-5 py-16 text-center">
          <GitCompareArrows className="mx-auto h-6 w-6 text-gray-400" />
          <p className="mt-3 text-sm font-medium text-gray-900">
            No case comparisons available
          </p>
          <p className="mt-1 text-sm text-gray-500">
            Try another status filter or wait for the run to finish.
          </p>
        </div>
      )}
    </div>
  );
}

export function RepositoryExperimentsWorkspace({
  data,
  projectId,
}: {
  data: ExperimentWorkspaceData;
  projectId: string;
}) {
  const initialRun = data.runs.find((run) => run.comparison) ?? data.runs[0];
  const [activeTab, setActiveTab] = useState<WorkspaceTab>(
    initialRun ? "compare" : "experiments",
  );
  const [selectedRunId, setSelectedRunId] = useState(initialRun?.id ?? "");
  const selectedRun =
    data.runs.find((run) => run.id === selectedRunId) ?? data.runs[0];
  const selectedExperiment = data.experiments.find(
    (experiment) => experiment.id === selectedRun?.experimentId,
  );
  const projectName = data.repository?.name ?? projectId;

  function openComparison(runId: string) {
    setSelectedRunId(runId);
    setActiveTab("compare");
  }

  if (data.error) {
    return (
      <section className="border-y border-red-200 bg-red-50 px-6 py-8">
        <div className="flex gap-3">
          <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-red-600" />
          <div>
            <h1 className="font-semibold text-red-900">
              Experiments could not be loaded
            </h1>
            <p className="mt-1 text-sm leading-6 text-red-700">{data.error}</p>
          </div>
        </div>
      </section>
    );
  }

  return (
    <div className="-mx-4 -mt-4 min-h-[calc(100vh-5rem)] bg-white sm:-mx-6 sm:-mt-6">
      <header className="border-b border-gray-200 px-5 pt-5">
        <div className="flex items-center gap-2 text-sm">
          <span className="font-medium text-gray-500">{projectName}</span>
          <span className="text-gray-300">/</span>
          <span className="font-semibold text-gray-950">Experiments</span>
        </div>
        <nav className="mt-5 flex gap-6">
          {(["experiments", "compare"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              onClick={() => setActiveTab(tab)}
              className={cn(
                "border-b-2 px-1 pb-3 text-sm font-medium capitalize",
                activeTab === tab
                  ? "border-violet-600 text-gray-950"
                  : "border-transparent text-gray-500 hover:text-gray-900",
              )}
            >
              {tab}
            </button>
          ))}
        </nav>
      </header>

      {activeTab === "experiments" ? (
        <>
          <section className="flex flex-col justify-between gap-4 px-5 py-6 sm:flex-row sm:items-end">
            <div>
              <h1 className="text-xl font-semibold text-gray-950">
                Repository experiments
              </h1>
              <p className="mt-1 text-sm text-gray-500">
                Git comparisons registered for this project.
              </p>
            </div>
            <p className="text-sm text-gray-500">
              {data.experiments.length} experiment
              {data.experiments.length === 1 ? "" : "s"}
            </p>
          </section>
          {data.experiments.length > 0 ? (
            <ExperimentCatalog data={data} onCompare={openComparison} />
          ) : (
            <div className="border-y border-gray-200 px-5 py-16 text-center">
              <FlaskConical className="mx-auto h-7 w-7 text-gray-400" />
              <p className="mt-3 font-medium text-gray-900">
                No experiments registered
              </p>
              <p className="mt-1 text-sm text-gray-500">
                Add an experiment definition to the repository to see it here.
              </p>
            </div>
          )}
        </>
      ) : (
        <>
          <section className="flex flex-col gap-4 border-b border-gray-200 px-5 py-4 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-center gap-2">
              <GitCompareArrows className="h-4 w-4 text-violet-600" />
              <p className="text-sm font-semibold text-gray-900">
                Comparison runs
              </p>
            </div>
            {data.runs.length > 0 && (
              <label className="flex items-center gap-3 text-sm text-gray-600">
                Run
                <select
                  value={selectedRun?.id ?? ""}
                  onChange={(event) => setSelectedRunId(event.target.value)}
                  className="h-10 min-w-72 rounded-md border border-gray-200 bg-white px-3 text-sm text-gray-900 outline-none focus:border-gray-400"
                >
                  {data.runs.map((run) => (
                    <option key={run.id} value={run.id}>
                      {data.experiments.find(
                        (experiment) => experiment.id === run.experimentId,
                      )?.name ?? run.experimentId}{" "}
                      · {run.status} · {formatDate(run.createdAt)}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </section>
          {selectedRun ? (
            <ComparisonWorkspace
              key={selectedRun.id}
              run={selectedRun}
              experimentName={
                selectedExperiment?.name ?? selectedRun.experimentId
              }
            />
          ) : (
            <div className="px-5 py-16 text-center">
              <GitCommitHorizontal className="mx-auto h-7 w-7 text-gray-400" />
              <p className="mt-3 font-medium text-gray-900">
                No comparison runs yet
              </p>
              <p className="mt-1 text-sm text-gray-500">
                Completed and running experiment comparisons will appear here.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
