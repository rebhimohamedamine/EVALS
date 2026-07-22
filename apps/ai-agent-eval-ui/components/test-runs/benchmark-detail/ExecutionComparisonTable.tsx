"use client";

import { CheckCircle2, XCircle } from "lucide-react";

import { cn } from "@/lib/utils";
import type { ExecutionRowSample } from "./types";
import { ExecutionRowsMiniTable, formatCellValue } from "./ExecutionRowsMiniTable";

function valuesMatch(a: unknown, b: unknown): boolean {
  return formatCellValue(a) === formatCellValue(b);
}

/**
 * Single-row (scalar/aggregate) query results — the common case for BIRD-style
 * questions — get a per-column ground-truth-vs-prediction comparison table.
 * Multi-row results don't reduce cleanly to that (which of N golden rows maps
 * to which of M predicted rows?), so they fall back to the original
 * side-by-side row tables instead.
 */
export function ExecutionComparisonTable({ execution }: { execution: ExecutionRowSample }) {
  const isSingleRow =
    execution.goldenRowCount === 1 &&
    execution.predictedRowCount === 1 &&
    execution.goldenRows.length === 1 &&
    execution.predictedRows.length === 1;

  if (!isSingleRow) {
    return (
      <div className="rounded-card bg-[#1e1e1e] p-3 text-xs text-white">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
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

  const golden = execution.goldenRows[0]!;
  const predicted = execution.predictedRows[0]!;
  const columns = Array.from(new Set([...Object.keys(golden), ...Object.keys(predicted)]));

  return (
    <div className="overflow-hidden rounded-card border border-border">
      <table className="w-full text-[13px]">
        <thead className="bg-background text-left text-[10.5px] uppercase tracking-wide text-text-tertiary">
          <tr>
            <th className="px-3 py-2 font-medium">Column</th>
            <th className="px-3 py-2 font-medium">Ground Truth</th>
            <th className="px-3 py-2 font-medium">Prediction</th>
            <th className="w-14 px-3 py-2 font-medium">Status</th>
          </tr>
        </thead>
        <tbody>
          {columns.map((column) => {
            const match = valuesMatch(golden[column], predicted[column]);
            return (
              <tr key={column} className={cn("border-t border-border", !match && "bg-error-soft/60")}>
                <td className="px-3 py-2 font-mono text-xs text-text-secondary">{column}</td>
                <td className="px-3 py-2 font-mono text-xs text-text-secondary">{formatCellValue(golden[column])}</td>
                <td className="px-3 py-2 font-mono text-xs text-text-secondary">{formatCellValue(predicted[column])}</td>
                <td className="px-3 py-2">
                  {match ? (
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  ) : (
                    <XCircle className="h-4 w-4 text-error" />
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {execution.recomputed ? (
        <p className="border-t border-border bg-warn-soft px-3 py-2 text-xs text-warn">
          Recomputed after the run — may not reflect the original run&apos;s data.
        </p>
      ) : null}
    </div>
  );
}
