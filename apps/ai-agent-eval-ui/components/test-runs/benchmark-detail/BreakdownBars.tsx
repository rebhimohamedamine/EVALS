"use client";

import { useState } from "react";

import { SectionCard } from "@/components/ui/SectionCard";
import type { BenchmarkBreakdownRow } from "@/types/evaluation-run-series";
import { formatPercent } from "./format";

const DEFAULT_VISIBLE_ROWS = 6;
const ACCENT = "#1F4B4A";

/** Horizontal bar breakdown (difficulty or domain) — rounded ends, width
 *  transition on data change. Every bar uses the single accent fill; bar
 *  length/percentage communicates the difference, not per-category color,
 *  so difficulty and domain read as one consistent system. A "View all"
 *  toggle appears once there are more rows than fit comfortably. */
export function BreakdownBars({
  title,
  rows,
  colorForRow = () => ACCENT,
}: {
  title: string;
  rows: BenchmarkBreakdownRow[];
  colorForRow?: (row: BenchmarkBreakdownRow) => string;
}) {
  const [showAll, setShowAll] = useState(false);
  const visibleRows = showAll ? rows : rows.slice(0, DEFAULT_VISIBLE_ROWS);

  return (
    <SectionCard
      title={title}
      className="h-full"
      action={
        rows.length > DEFAULT_VISIBLE_ROWS ? (
          <button
            type="button"
            onClick={() => setShowAll((value) => !value)}
            className="text-sm font-medium text-accent hover:opacity-80"
          >
            {showAll ? "Show less" : `View all (${rows.length})`}
          </button>
        ) : undefined
      }
    >
      {rows.length === 0 ? (
        <p className="text-sm text-text-secondary">No cases in this run.</p>
      ) : (
        <div className="space-y-5">
          {visibleRows.map((row) => (
            <div key={row.label} className="grid grid-cols-[minmax(96px,140px)_1fr_48px_84px] items-center gap-3">
              <span className="truncate text-[13px] font-medium capitalize text-text-secondary">
                {row.label.replaceAll("_", " ")}
              </span>
              <div className="h-3 overflow-hidden rounded-full bg-accent-soft">
                <div
                  className="h-full rounded-full transition-[width] duration-500 ease-out"
                  style={{ width: `${row.passRate * 100}%`, backgroundColor: colorForRow(row) }}
                />
              </div>
              <span className="text-right text-[13px] font-semibold text-text-primary">{formatPercent(row.passRate)}</span>
              <span className="text-right text-xs text-text-tertiary">{row.total.toLocaleString()} cases</span>
            </div>
          ))}
        </div>
      )}
    </SectionCard>
  );
}
