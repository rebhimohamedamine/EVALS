import { AlertTriangle, Clock3, GitFork } from "lucide-react";
import type { InsightRow } from "./types";

const ICON = { alert: AlertTriangle, clock: Clock3, fork: GitFork };

type InsightRowsProps = {
  rows: InsightRow[];
  onSelectNode?: (nodeId: string) => void;
};

export function InsightRows({ rows, onSelectNode }: InsightRowsProps) {
  return (
    <article
      className="rounded-xl border"
      style={{ borderColor: "var(--line)", backgroundColor: "var(--card)" }}
      data-test="agent-map-insight-rows"
    >
      <div className="border-b px-5 py-3.5" style={{ borderColor: "var(--line)" }}>
        <h2 className="text-[15px] font-semibold" style={{ color: "var(--text)" }}>
          What stands out
        </h2>
      </div>
      {rows.length === 0 ? (
        <p className="px-5 py-6 text-[13px]" style={{ color: "var(--muted)" }}>
          Nothing notable in this window.
        </p>
      ) : (
        <ul className="divide-y" style={{ borderColor: "var(--line)" }}>
          {rows.map((row) => {
            const Icon = ICON[row.icon];
            return (
              <li key={row.id} className="border-t first:border-t-0" style={{ borderColor: "var(--line)" }}>
                <div className="flex items-start gap-3 px-5 py-3.5">
                  <span
                    className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg"
                    style={{
                      backgroundColor: row.alert ? "var(--redsoft)" : "var(--sel)",
                      color: row.alert ? "var(--red)" : "var(--accent)",
                    }}
                  >
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13.5px] font-semibold" style={{ color: "var(--text)" }}>
                      {row.headline}
                    </p>
                    <p className="mt-0.5 text-[12.5px]" style={{ color: "var(--muted)" }}>
                      {row.detail}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <span
                      className="font-mono text-[12.5px] font-semibold"
                      style={{ color: row.alert ? "var(--red)" : "var(--text)" }}
                    >
                      {row.metric}
                    </span>
                    {row.nodeId ? (
                      <button
                        type="button"
                        onClick={() => onSelectNode?.(row.nodeId!)}
                        className="rounded-md border px-2 py-1 text-[11.5px] font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                        style={{ borderColor: "var(--line)", color: "var(--text)" }}
                      >
                        View
                      </button>
                    ) : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </article>
  );
}
