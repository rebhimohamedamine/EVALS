"use client";

import { cn } from "@/lib/utils";
import type { CaseMetric } from "./types";
import { scoreTone } from "./format";

/** Clean metric|score table for a single case's metrics — replaces a flat
 *  list, still hover-syncs with the per-case radar chart via the same
 *  hoveredMetricKey state the caller already owns. */
export function MetricScoresTable({
  metrics,
  hoveredMetricKey,
  onHoverMetric,
}: {
  metrics: CaseMetric[];
  hoveredMetricKey: string | null;
  onHoverMetric: (key: string | null) => void;
}) {
  return (
    <div className="overflow-hidden rounded-card border border-border">
      <table className="w-full text-[13px]">
        <thead className="bg-background text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
          <tr>
            <th className="px-3 py-2 font-medium">Metric</th>
            <th className="w-20 px-3 py-2 text-right font-medium">Score</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((metric) => (
            <tr
              key={metric.name}
              onMouseEnter={() => onHoverMetric(metric.name)}
              onMouseLeave={() => onHoverMetric(null)}
              className={cn(
                "cursor-default border-t border-border transition-colors",
                hoveredMetricKey === metric.name && "bg-accent-soft",
              )}
            >
              <td className="px-3 py-2">
                <p className="font-medium capitalize text-text-primary">{metric.name.replaceAll("_", " ")}</p>
                {metric.detail ? <p className="mt-0.5 text-xs text-text-secondary">{metric.detail}</p> : null}
              </td>
              <td className="px-3 py-2 text-right">
                <span
                  className={cn(
                    "inline-flex min-w-12 justify-center rounded-full px-2 py-0.5 text-xs font-semibold",
                    scoreTone(metric.score),
                  )}
                >
                  {metric.score.toFixed(2)}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
