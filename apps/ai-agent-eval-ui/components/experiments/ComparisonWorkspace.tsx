"use client";

import { useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ChevronDown,
  Clock3,
  ShieldCheck,
  ShieldX,
} from "lucide-react";

import { GitContextBar } from "@/components/experiments/GitRefDisplay";
import {
  computePercentDelta,
  deltaTextClass,
  displayValue,
  formatExperimentDate,
  formatLatencyComparison,
  formatLatencyDuration,
  formatMetricValue,
  formatPercentDelta,
  formatSignedDelta,
  variantRefLabel,
  winnerLabel,
} from "@/components/experiments/experiment-utils";
import { cn } from "@/lib/utils";
import type {
  ExperimentCase,
  ExperimentCaseComparison,
  ExperimentPairedStats,
  RepositoryExperimentRun,
} from "@/types/repository-experiments";

type CaseFilter = "all" | ExperimentCaseComparison["status"];

function formatScoreChipValue(score: number | undefined) {
  if (score == null || Number.isNaN(score)) return "—";
  if (score === 0 || score === 1) return `${score}/1`;
  if (score >= 0 && score <= 1) return `${(score * 100).toFixed(0)}%`;
  return score.toFixed(2);
}

function MetricChip({
  label,
  value,
  tone = "neutral",
}: {
  label: string;
  value: string;
  tone?: "neutral" | "success" | "failure";
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium",
        tone === "success" && "bg-emerald-50 text-emerald-800 ring-1 ring-emerald-100",
        tone === "failure" && "bg-red-50 text-red-800 ring-1 ring-red-100",
        tone === "neutral" && "bg-gray-50 text-gray-800 ring-1 ring-gray-200",
      )}
    >
      <span className="text-gray-500">{label}:</span>
      {value}
    </span>
  );
}

function SystemMetricRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-1.5">
      <dt className="text-[13px] text-gray-500">{label}</dt>
      <dd className="text-[13px] font-medium tabular-nums text-gray-900">{value}</dd>
    </div>
  );
}

function VariantCompareColumn({ title, item }: { title: string; item?: ExperimentCase }) {
  const score = item?.score;
  const passed = item?.passed;

  return (
    <div className="min-w-0 border-l border-gray-200 first:border-l-0">
      <div className="border-b border-gray-200 px-4 py-3">
        <h3 className="truncate text-[13px] font-semibold text-gray-950">{title}</h3>
      </div>

      <div className="px-4 py-4">
        <p className="text-[11px] font-medium uppercase tracking-wide text-gray-400">Trace metrics</p>

        <div className="mt-3">
          <p className="text-[13px] text-gray-500">Eval quality</p>
          <div className="mt-2 flex flex-wrap gap-2">
            <MetricChip label="Score" value={formatScoreChipValue(score)} />
            <MetricChip
              label="Result"
              value={passed === undefined ? "—" : passed ? "Passed" : "Failed"}
              tone={passed === undefined ? "neutral" : passed ? "success" : "failure"}
            />
          </div>
        </div>

        <div className="mt-5">
          <p className="text-[13px] text-gray-500">System metrics</p>
          <dl className="mt-2 divide-y divide-gray-100">
            <SystemMetricRow label="Latency" value={formatLatencyDuration(item?.latencyMs)} />
            <SystemMetricRow label="Prompt tokens" value={formatMetricValue(item?.tokens?.prompt)} />
            <SystemMetricRow
              label="Completion tokens"
              value={formatMetricValue(item?.tokens?.completion)}
            />
            <SystemMetricRow label="Total tokens" value={formatMetricValue(item?.tokens?.total)} />
          </dl>
        </div>
      </div>

      <details className="group border-t border-gray-200">
        <summary className="flex cursor-pointer list-none items-center justify-between px-4 py-3 text-[13px] font-medium text-gray-700 hover:bg-gray-50">
          Details
          <ChevronDown className="h-4 w-4 text-gray-400 transition-transform group-open:rotate-180" />
        </summary>
        <div className="space-y-4 border-t border-gray-100 px-4 py-4">
          {[
            ["Input", displayValue(item?.input)],
            ["Expected", displayValue(item?.expected)],
            ["Output", displayValue(item?.output)],
          ].map(([label, value]) => (
            <div key={label}>
              <p className="text-[12px] font-medium uppercase tracking-wide text-gray-400">
                {label}
              </p>
              <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words font-sans text-[13px] leading-6 text-gray-800">
                {value}
              </pre>
            </div>
          ))}
          {(item?.error || item?.errorMessage) && (
            <p className="text-[13px] text-red-700">{item.error ?? item.errorMessage}</p>
          )}
          {item?.artifacts && Object.keys(item.artifacts).length > 0 && (
            <div>
              <p className="text-[12px] font-medium uppercase tracking-wide text-gray-400">
                Artifacts
              </p>
              <pre className="mt-1.5 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md bg-gray-950 p-3 text-xs leading-5 text-gray-100">
                {JSON.stringify(item.artifacts, null, 2)}
              </pre>
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

function RunSummaryStrip({ run }: { run: RepositoryExperimentRun }) {
  const comparison = run.comparison;
  if (!comparison) return null;

  const tokenMetric = comparison.metrics.find((metric) =>
    metric.metric.toLowerCase().includes("token"),
  );
  const latencyMetric = comparison.metrics.find((metric) =>
    metric.metric.toLowerCase().includes("latency"),
  );
  const guardrailsPassed = comparison.guardrails.filter((item) => item.passed).length;
  const guardrailsTotal = comparison.guardrails.length;

  return (
    <section className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-gray-200 px-5 py-3 text-[13px]">
      <span className="font-medium text-gray-900">Winner: {winnerLabel(comparison.winner)}</span>
      <span className="text-gray-300">·</span>
      <span>
        <span className="text-emerald-700">{comparison.summary.improved} improved</span>
        <span className="mx-1.5 text-gray-300">/</span>
        <span className="text-red-600">{comparison.summary.regressed} regressed</span>
      </span>
      <span className="text-gray-300">·</span>
      <span className="inline-flex items-center gap-1.5 text-gray-700">
        {guardrailsPassed === guardrailsTotal ? (
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
        ) : (
          <ShieldX className="h-3.5 w-3.5 text-red-600" />
        )}
        Guardrails {guardrailsPassed}/{guardrailsTotal}
      </span>
      {latencyMetric?.delta != null ? (
        <>
          <span className="text-gray-300">·</span>
          <span className={deltaTextClass(latencyMetric.delta, "lower_is_better")}>
            Avg latency {formatSignedDelta(latencyMetric.delta, "latency")}
            {formatPercentDelta(latencyMetric.deltaPct ?? null)
              ? ` ${formatPercentDelta(latencyMetric.deltaPct ?? null)}`
              : ""}
          </span>
        </>
      ) : null}
      {tokenMetric?.delta != null ? (
        <>
          <span className="text-gray-300">·</span>
          <span
            className={cn(
              "inline-flex items-center gap-1",
              deltaTextClass(tokenMetric.delta, "lower_is_better"),
            )}
          >
            {tokenMetric.delta > 0 ? (
              <ArrowUp className="h-3 w-3" />
            ) : tokenMetric.delta < 0 ? (
              <ArrowDown className="h-3 w-3" />
            ) : null}
            Tokens {formatSignedDelta(tokenMetric.delta, "totalTokens")}
          </span>
        </>
      ) : null}
    </section>
  );
}

function StatsCard({
  label,
  stats,
  unit,
}: {
  label: string;
  stats: ExperimentPairedStats;
  unit?: string;
}) {
  const ci = stats.bootstrapCI;
  const headline =
    stats.nPaired === 0
      ? "No paired data"
      : stats.direction === "improved"
        ? "Significant improvement"
        : stats.direction === "regressed"
          ? "Significant regression"
          : "No significant change";
  const tone =
    stats.direction === "improved"
      ? "border-emerald-200 bg-emerald-50 text-emerald-800"
      : stats.direction === "regressed"
        ? "border-red-200 bg-red-50 text-red-800"
        : "border-gray-200 bg-gray-50 text-gray-700";
  const formatDelta = (value: number) =>
    `${value > 0 ? "+" : ""}${value.toFixed(unit === "tokens" ? 1 : 3)}${
      unit ? ` ${unit}` : ""
    }`;

  return (
    <div className={cn("rounded-md border px-3 py-2.5", tone)}>
      <p className="text-[11px] font-medium uppercase tracking-wide opacity-70">{label}</p>
      <p className="mt-0.5 text-[13px] font-semibold">{headline}</p>
      <p className="mt-1 text-[11px] tabular-nums opacity-80">
        {stats.nPaired} paired
        {stats.nMissingA + stats.nMissingB > 0
          ? ` · ${stats.nMissingA + stats.nMissingB} missing excluded`
          : ""}
        {ci
          ? ` · mean Δ ${formatDelta(ci.mean)} · 95% CI [${formatDelta(ci.lo)}, ${formatDelta(ci.hi)}]`
          : ""}
      </p>
    </div>
  );
}

function ExperimentStatistics({ run }: { run: RepositoryExperimentRun }) {
  const stats = run.comparison?.stats;
  if (!stats) return null;
  const primaryUnit = stats.primaryMetric.metric.toLowerCase().includes("token")
    ? "tokens"
    : undefined;

  return (
    <section
      data-test="experiment-significance"
      className="grid gap-2 border-b border-gray-200 px-5 py-3 md:grid-cols-2"
    >
      <StatsCard
        label={`${stats.primaryMetric.metric} impact`}
        stats={stats.primaryMetric}
        unit={primaryUnit}
      />
      <StatsCard label="Quality impact" stats={stats.quality} />
    </section>
  );
}

export function ComparisonWorkspace({
  run,
  experimentName,
  repositoryName,
}: {
  run: RepositoryExperimentRun;
  experimentName: string;
  repositoryName?: string;
}) {
  const [caseFilter, setCaseFilter] = useState<CaseFilter>("all");
  const [caseIndex, setCaseIndex] = useState(0);
  const baseline = run.variants[0];
  const candidate = run.variants[1];

  const cases = useMemo(() => {
    const allCases = run.caseComparisons ?? [];
    return caseFilter === "all"
      ? allCases
      : allCases.filter((item) => item.status === caseFilter);
  }, [caseFilter, run.caseComparisons]);

  const selectedCase = cases[Math.min(caseIndex, Math.max(cases.length - 1, 0))];

  function changeFilter(value: CaseFilter) {
    setCaseFilter(value);
    setCaseIndex(0);
  }

  const baseTitle = baseline ? variantRefLabel(baseline) : "Base";
  const compareTitle = candidate ? variantRefLabel(candidate) : "Compare";
  const latencyComparison = selectedCase
    ? formatLatencyComparison({
        baselineMs: selectedCase.baseline?.latencyMs,
        candidateMs: selectedCase.candidate?.latencyMs,
      })
    : null;
  const tokenDelta = selectedCase?.totalTokensDelta ?? null;
  const tokenDeltaPct =
    selectedCase && tokenDelta != null
      ? computePercentDelta(selectedCase.baseline?.tokens?.total, tokenDelta, "tokens")
      : null;

  return (
    <div className="min-w-0">
      <GitContextBar
        baseline={baseline}
        candidate={candidate}
        repositoryName={repositoryName}
      />

      <section className="border-b border-gray-200 px-5 py-3">
        <h2 className="text-[15px] font-medium text-gray-950">{experimentName}</h2>
        <p className="mt-0.5 text-[12px] text-gray-500">
          {formatExperimentDate(run.completedAt ?? run.createdAt)}
        </p>
      </section>

      {run.errorMessage ? (
        <div className="flex gap-3 border-b border-red-200 bg-red-50 px-5 py-3 text-[13px] text-red-700">
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          {run.errorMessage}
        </div>
      ) : null}

      {run.comparison ? (
        <>
          <RunSummaryStrip run={run} />
          <ExperimentStatistics run={run} />
        </>
      ) : (
        <div className="flex items-center gap-3 border-b border-gray-200 bg-gray-50 px-5 py-4">
          <Clock3 className="h-4 w-4 text-gray-500" />
          <p className="text-[13px] text-gray-700">
            Comparison results will appear here when the run finishes.
          </p>
        </div>
      )}

      <section className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-200 px-5 py-3">
        <div className="flex items-center gap-3">
          <p className="text-[13px] font-medium text-gray-900">
            {cases.length === 0 ? 0 : caseIndex + 1} of {cases.length} inputs
          </p>
          <div className="flex gap-1">
            <button
              type="button"
              aria-label="Previous input"
              disabled={caseIndex === 0 || cases.length === 0}
              onClick={() => setCaseIndex((value) => Math.max(0, value - 1))}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-40"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              aria-label="Next input"
              disabled={caseIndex >= cases.length - 1}
              onClick={() => setCaseIndex((value) => Math.min(cases.length - 1, value + 1))}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-gray-200 text-gray-700 hover:bg-gray-100 disabled:opacity-40"
            >
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          {selectedCase ? (
            <span className="text-[12px] capitalize text-gray-500">{selectedCase.status}</span>
          ) : null}
        </div>
        <label className="flex items-center gap-2 text-[13px] text-gray-600">
          Filter
          <select
            value={caseFilter}
            onChange={(event) => changeFilter(event.target.value as CaseFilter)}
            className="h-8 rounded-md border border-gray-200 bg-white px-2.5 text-[13px] text-gray-900"
          >
            {(["all", "improved", "regressed", "unchanged", "missing"] as const).map((filter) => (
              <option key={filter} value={filter}>
                {filter === "all" ? "All" : filter.charAt(0).toUpperCase() + filter.slice(1)}
              </option>
            ))}
          </select>
        </label>
      </section>

      {selectedCase ? (
        <>
          {(latencyComparison || tokenDelta != null) && (
            <section className="flex flex-wrap items-center gap-x-4 gap-y-1 border-b border-gray-200 bg-gray-50/60 px-5 py-2.5 text-[13px]">
              {latencyComparison ? (
                <span className="text-gray-700">
                  <span className="font-medium">Latency</span> {latencyComparison.values}
                  <span
                    className={cn(
                      "ml-2 font-medium",
                      deltaTextClass(latencyComparison.delta, "lower_is_better"),
                    )}
                  >
                    {latencyComparison.annotation}
                  </span>
                </span>
              ) : null}
              {tokenDelta != null ? (
                <span className={cn("font-medium", deltaTextClass(tokenDelta, "lower_is_better"))}>
                  Tokens {tokenDelta > 0 ? "+" : ""}
                  {tokenDelta.toLocaleString()}
                  {formatPercentDelta(tokenDeltaPct)
                    ? ` (${formatPercentDelta(tokenDeltaPct)})`
                    : ""}
                </span>
              ) : null}
            </section>
          )}
          <div className="grid lg:grid-cols-2">
            <VariantCompareColumn title={baseTitle} item={selectedCase.baseline} />
            <VariantCompareColumn title={compareTitle} item={selectedCase.candidate} />
          </div>
        </>
      ) : (
        <div className="px-5 py-16 text-center">
          <p className="text-[13px] font-medium text-gray-900">No comparisons available</p>
          <p className="mt-1 text-[13px] text-gray-500">
            Try another filter or wait for the run to finish.
          </p>
        </div>
      )}
    </div>
  );
}
