import { flattenMetricItems, type MetricDisplayItem } from "../TraceSessionInspector";
import type { MetricResultValue } from "../metric-results";

function toneDotColor(tone: MetricDisplayItem["tone"]): string {
  if (tone === "good") return "#2fa36b";
  if (tone === "bad") return "#c62828";
  return "var(--muted)";
}

export function FeedbackScoresTab({ metrics }: { metrics: Record<string, MetricResultValue> | undefined }) {
  const items = flattenMetricItems(metrics);

  if (items.length === 0) {
    return (
      <div className="rounded-lg border p-4 text-[13px]" style={{ borderColor: "var(--line)", color: "var(--muted)" }}>
        No feedback scores recorded for this selection.
      </div>
    );
  }

  return (
    <div className="divide-y rounded-lg border" style={{ borderColor: "var(--line)" }}>
      {items.map((item) => (
        <div key={item.label} className="flex min-h-11 items-center justify-between gap-3 px-3 py-2" style={{ borderColor: "var(--line)" }}>
          <div className="flex min-w-0 items-center gap-2">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: toneDotColor(item.tone) }} aria-hidden="true" />
            <span className="min-w-0 truncate text-[13px] font-medium">{item.label}</span>
          </div>
          <span className="shrink-0 font-mono text-[12.5px]" style={{ color: "var(--muted)" }} title={item.detail ?? undefined}>
            {item.value ?? "—"}
          </span>
        </div>
      ))}
    </div>
  );
}
