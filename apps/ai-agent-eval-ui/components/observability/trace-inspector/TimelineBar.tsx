import { formatSpanDuration } from "./tree-model";

export function TimelineBar({
  leftPct,
  widthPct,
  color,
  muted = false,
  label,
}: {
  leftPct: number;
  widthPct: number;
  color: string;
  muted?: boolean;
  label?: string;
}) {
  return (
    <div
      className="relative h-[6px] rounded-[3px]"
      style={{ background: "var(--track)" }}
      title={label}
    >
      <div
        className="absolute h-[6px] rounded-[3px]"
        style={{
          left: `${leftPct}%`,
          width: `${widthPct}%`,
          background: color,
          opacity: muted ? 0.45 : 1,
        }}
      />
    </div>
  );
}

export function buildSegmentLabel(startMs: number, durationMs: number, totalMs: number): string {
  const offset = formatSpanDuration(Math.max(startMs, 0));
  const duration = formatSpanDuration(durationMs);
  const pct = totalMs > 0 ? ((durationMs / totalMs) * 100).toFixed(1) : "0.0";
  return `start +${offset}, ${duration}, ${pct}% of trace`;
}

export function UnattributedBar({ segments }: { segments: Array<{ leftPct: number; widthPct: number }> }) {
  return (
    <div className="relative h-[6px] rounded-[3px]" style={{ background: "var(--track)" }}>
      {segments.map((segment, index) => (
        <div
          key={index}
          className="absolute h-[6px] rounded-[3px]"
          style={{
            left: `${segment.leftPct}%`,
            width: `${segment.widthPct}%`,
            backgroundImage:
              "repeating-linear-gradient(45deg, var(--line2) 0 3px, transparent 3px 6px)",
          }}
        />
      ))}
    </div>
  );
}
