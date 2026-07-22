"use client";

import { Sparkles } from "lucide-react";

import { SectionCard } from "@/components/ui/SectionCard";
import { cn } from "@/lib/utils";
import type { BenchmarkRunDetail } from "@/types/evaluation-run-series";
import { formatLatency, formatPercent, metricLabel } from "./format";

type Insight = {
  tone: "success" | "error" | "neutral";
  label: string;
  value: string;
};

const VALUE_CLASSES: Record<Insight["tone"], string> = {
  success: "text-success",
  error: "text-error",
  neutral: "text-text-primary",
};

/** Auto-generated observations, entirely derived from data already on
 *  `detail` (difficulty/domain/metric breakdowns + summary) — no new
 *  backend fields needed. */
function buildInsights(detail: BenchmarkRunDetail): Insight[] {
  const insights: Insight[] = [];

  const domains = detail.domains.filter((row) => row.total > 0);
  if (domains.length > 0) {
    const best = domains.reduce((a, b) => (b.passRate > a.passRate ? b : a));
    insights.push({
      tone: "success",
      label: "Best-performing domain",
      value: `${best.label} · ${formatPercent(best.passRate)}`,
    });
    const worst = domains.reduce((a, b) => (b.passRate < a.passRate ? b : a));
    if (worst.label !== best.label) {
      insights.push({
        tone: "error",
        label: "Weakest domain",
        value: `${worst.label} · ${formatPercent(worst.passRate)}`,
      });
    }
  }

  const difficulties = detail.difficulty.filter((row) => row.total > 0);
  if (difficulties.length > 0) {
    const strongest = difficulties.reduce((a, b) => (b.passRate > a.passRate ? b : a));
    insights.push({
      tone: "success",
      label: "Strongest difficulty",
      value: `${strongest.label} · ${formatPercent(strongest.passRate)}`,
    });
  }

  const metrics = detail.metrics.filter((row) => row.count > 0);
  if (metrics.length > 0) {
    const weakest = metrics.reduce((a, b) => (b.avgScore < a.avgScore ? b : a));
    insights.push({
      tone: "error",
      label: "Weakest metric",
      value: `${metricLabel(weakest.name)} · ${formatPercent(weakest.avgScore)}`,
    });
  }

  insights.push({
    tone: "neutral",
    label: "Average runtime",
    value: `${formatLatency(detail.summary.avgLatencyMs)} per case`,
  });

  return insights;
}

export function InsightsPanel({ detail }: { detail: BenchmarkRunDetail }) {
  const insights = buildInsights(detail);

  return (
    <SectionCard
      title={
        <span className="inline-flex items-center gap-2">
          <Sparkles className="h-4 w-4 text-accent" />
          Insights
        </span>
      }
      className="h-full"
      bodyClassName="p-0"
    >
      {insights.map((insight, index) => (
        <div
          key={insight.label}
          className={cn(
            "px-5 py-4 sm:px-6",
            index > 0 && "border-t border-border",
          )}
        >
          <p className="text-[10.5px] font-medium uppercase tracking-wide text-text-tertiary">{insight.label}</p>
          <p className={cn("mt-1 truncate text-[13px] font-bold", VALUE_CLASSES[insight.tone])}>{insight.value}</p>
        </div>
      ))}
    </SectionCard>
  );
}
