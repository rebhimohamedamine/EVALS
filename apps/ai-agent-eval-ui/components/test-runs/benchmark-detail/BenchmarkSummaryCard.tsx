"use client";

import { TrendingUp } from "lucide-react";

import { metricLabel } from "./format";

/** Any benchmark that isn't scored by averaging per-case metrics (e.g.
 *  RelBench's roc_auc / nmae) sets `official_metric` + `official_value` on
 *  benchmarkMeta.summary at run creation — this card is generic over that
 *  shape rather than RelBench-specific, so any future non-SQL benchmark
 *  gets the same display for free. Renders nothing when the run didn't set
 *  a summary (the SQL benchmark family doesn't, and shouldn't need to). */
export function BenchmarkSummaryCard({
  summary,
}: {
  summary: Record<string, unknown> | null;
}) {
  if (!summary || Object.keys(summary).length === 0) return null;

  const officialMetric = typeof summary["official_metric"] === "string" ? summary["official_metric"] : null;
  const officialValue = summary["official_value"];
  const baselineValue = summary["baseline_value"];
  const rest = Object.entries(summary).filter(
    ([key]) => !["official_metric", "official_value", "baseline_value"].includes(key),
  );

  return (
    <div className="flex flex-col gap-4 rounded-card border border-border bg-surface p-5">
      <div className="flex items-center gap-2">
        <TrendingUp className="h-4 w-4 text-text-tertiary" />
        <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">
          Official benchmark metric
        </p>
      </div>
      <div className="flex flex-wrap items-baseline gap-x-8 gap-y-3">
        {officialMetric && officialValue !== undefined && (
          <div className="flex flex-col gap-1">
            <span className="text-[10.5px] uppercase tracking-wide text-text-tertiary">
              {metricLabel(officialMetric)}
            </span>
            <span className="font-heading text-[22px] font-bold leading-none tabular-nums text-text-primary">
              {formatSummaryValue(officialValue)}
            </span>
          </div>
        )}
        {baselineValue !== undefined && (
          <div className="flex flex-col gap-1">
            <span className="text-[10.5px] uppercase tracking-wide text-text-tertiary">Baseline</span>
            <span className="font-heading text-[22px] font-bold leading-none tabular-nums text-text-tertiary">
              {formatSummaryValue(baselineValue)}
            </span>
          </div>
        )}
      </div>
      {rest.length > 0 && (
        <div className="flex flex-wrap gap-x-6 gap-y-1 border-t border-border pt-3 text-xs text-text-tertiary">
          {rest.map(([key, value]) => (
            <span key={key}>
              {metricLabel(key)}: <span className="text-text-secondary">{formatSummaryValue(value)}</span>
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function formatSummaryValue(value: unknown): string {
  if (typeof value === "number") return Number.isInteger(value) ? String(value) : value.toFixed(3);
  if (value === null || value === undefined) return "—";
  return String(value);
}
