"use client";

import { cn } from "@/lib/utils";
import { formatPercent, metricLabel, scoreTone } from "@/components/test-runs/benchmark-detail/format";

type MetricAverage = {
  name: string;
  category: string;
  avgScore: number;
  passRate: number;
  count: number;
};

/** Run-level metric averages table — same {name, avgScore, passRate, count}
 *  shape the benchmark, single-turn, and multi-turn detail endpoints all
 *  return for `metrics`, so this one component covers all three. */
export function RunMetricsBreakdown({ metrics }: { metrics: MetricAverage[] }) {
  if (metrics.length === 0) {
    return (
      <p className="text-sm text-text-secondary">No metrics recorded for this run.</p>
    );
  }

  return (
    <div className="overflow-hidden rounded-card border border-border">
      <table className="w-full text-[13px]">
        <thead className="bg-background text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
          <tr>
            <th className="px-3 py-2 font-medium">Metric</th>
            <th className="w-24 px-3 py-2 text-right font-medium">Avg score</th>
            <th className="w-24 px-3 py-2 text-right font-medium">Pass rate</th>
            <th className="w-16 px-3 py-2 text-right font-medium">Cases</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr key={metric.name} className="border-t border-border">
              <td className="px-3 py-2 font-medium capitalize text-text-primary">
                {metricLabel(metric.name)}
              </td>
              <td className="px-3 py-2 text-right">
                <span
                  className={cn(
                    "inline-flex min-w-12 justify-center rounded-full px-2 py-0.5 text-xs font-semibold",
                    scoreTone(metric.avgScore),
                  )}
                >
                  {metric.avgScore.toFixed(2)}
                </span>
              </td>
              <td className="px-3 py-2 text-right text-text-secondary">
                {formatPercent(metric.passRate)}
              </td>
              <td className="px-3 py-2 text-right text-text-secondary">{metric.count}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
