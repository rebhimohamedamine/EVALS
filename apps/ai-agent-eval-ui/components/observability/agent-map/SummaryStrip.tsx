import { cn } from "@/lib/utils";
import type { SummaryCell } from "./types";

type SummaryStripProps = {
  cells: SummaryCell[];
  compareEnabled: boolean;
};

// Fixed 4-cell strip (2 cols on narrow screens, 4 on wider ones) — border
// placement per cell is hardcoded for that exact 2x2 / 1x4 layout.
const CELL_BORDER_CLASS = [
  "",
  "border-l",
  "border-t sm:border-t-0 sm:border-l",
  "border-l border-t sm:border-t-0",
];

export function SummaryStrip({ cells, compareEnabled }: SummaryStripProps) {
  return (
    <section
      className="grid grid-cols-2 rounded-xl border sm:grid-cols-4"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }}
      data-test="agent-map-summary-strip"
    >
      {cells.map((cell, index) => (
        <div
          key={cell.key}
          className={cn("px-4 py-3.5", CELL_BORDER_CLASS[index])}
          style={{ borderColor: "var(--line)" }}
        >
          <p className="text-[11px] font-medium uppercase tracking-wide" style={{ color: "var(--muted)" }}>
            {cell.label}
          </p>
          <p
            className="mt-1 font-mono text-[22px] font-semibold leading-7"
            style={{ color: cell.alert ? "var(--red)" : "var(--text)" }}
          >
            {cell.value}
          </p>
          <div className="mt-0.5 flex items-center gap-2">
            <p className="text-[12.5px]" style={{ color: "var(--muted)" }}>
              {cell.sub}
            </p>
            {compareEnabled && cell.deltaLabel ? (
              <span
                className="rounded-full border px-1.5 py-0.5 font-mono text-[11px] font-medium"
                style={{
                  borderColor: "var(--line)",
                  color: cell.deltaAlert ? "var(--red)" : "var(--muted)",
                }}
              >
                {cell.deltaLabel}
              </span>
            ) : null}
          </div>
        </div>
      ))}
    </section>
  );
}
