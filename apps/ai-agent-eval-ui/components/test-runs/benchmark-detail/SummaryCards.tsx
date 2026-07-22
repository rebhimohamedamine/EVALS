"use client";

import type { LucideIcon } from "lucide-react";
import { CheckCircle2, Clock, ListChecks, Target, TrendingUp, XCircle } from "lucide-react";

import { cn } from "@/lib/utils";
import type { BenchmarkRunDetail } from "@/types/evaluation-run-series";
import { formatLatency, formatPercent, metricLabel } from "./format";

// Number is the dominant element; color is reserved strictly for pass/fail
// semantics (see the benchmark-detail visual system notes) — neutral cards
// stay text-primary, no per-card icon tinting.
type CardTone = "neutral" | "success" | "error";

const VALUE_CLASSES: Record<CardTone, string> = {
  neutral: "text-text-primary",
  success: "text-success",
  error: "text-error",
};

function Card({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  tone: CardTone;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-card border border-border bg-surface p-5">
      <div className="flex items-center justify-between">
        <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">{label}</p>
        <Icon className="h-4 w-4 text-text-tertiary" />
      </div>
      <p className={cn("font-heading text-[22px] font-bold leading-none tabular-nums", VALUE_CLASSES[tone])}>
        {value}
      </p>
    </div>
  );
}

/**
 * The 6-card KPI row. Execution Accuracy and "top metric" gracefully fall
 * back to the run's primary pass rate when the run wasn't scored with the
 * sql-fine-grained pack (older runs, or non-SQL benchmarks) — so this row
 * never shows placeholder/empty cards, just different data.
 */
export function SummaryCards({
  detail,
  metric,
}: {
  detail: BenchmarkRunDetail;
  metric: string;
}) {
  const executionAccuracy = detail.metrics.find((item) => item.name === "execution_accuracy");
  // Prefer a fine-grained diagnostic metric for the "top metric" slot over
  // trivially-high ones like sql_syntax_valid (most generated SQL parses
  // fine even when it's the wrong query) — falls back to any other scored
  // metric if this run predates the sql-fine-grained pack.
  const fineGrainedNames = new Set([
    "table_retrieval_f1",
    "column_mapping_f1",
    "join_key_f1",
    "domain_knowledge_f1",
    "query_decomposition_score",
  ]);
  const otherMetrics = detail.metrics.filter((item) => item.name !== "execution_accuracy");
  const topMetric = (
    otherMetrics.some((item) => fineGrainedNames.has(item.name))
      ? otherMetrics.filter((item) => fineGrainedNames.has(item.name))
      : otherMetrics
  ).reduce<BenchmarkRunDetail["metrics"][number] | null>(
    (best, item) => (!best || item.avgScore > best.avgScore ? item : best),
    null,
  );
  const fallbackScore = detail.summary.passRate;

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3 xl:grid-cols-6">
      <Card icon={ListChecks} label="Total Cases" value={detail.summary.totalCases.toLocaleString()} tone="neutral" />
      <Card icon={CheckCircle2} label="Passed" value={detail.summary.passedCases.toLocaleString()} tone="success" />
      <Card icon={XCircle} label="Failed" value={detail.summary.failedCases.toLocaleString()} tone="error" />
      <Card
        icon={Target}
        label={executionAccuracy ? "Execution Accuracy" : metricLabel(metric)}
        value={formatPercent(executionAccuracy?.avgScore ?? fallbackScore)}
        tone="neutral"
      />
      <Card icon={Clock} label="Average Runtime" value={formatLatency(detail.summary.avgLatencyMs)} tone="neutral" />
      <Card
        icon={TrendingUp}
        label={topMetric ? metricLabel(topMetric.name) : "Pass Rate"}
        value={formatPercent(topMetric?.avgScore ?? fallbackScore)}
        tone="neutral"
      />
    </div>
  );
}
