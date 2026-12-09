"use client";

type ChartPoint = {
  x: number;
  y: number;
  label?: string;
  color?: string;
};

type EviChartProps = {
  kind: "scatter" | "bar";
  title: string;
  xLabel: string;
  yLabel: string;
  points: ChartPoint[];
};

export function EviChart({ kind, title, xLabel, yLabel, points }: EviChartProps) {
  const width = 280;
  const height = 160;
  const pad = { top: 16, right: 12, bottom: 28, left: 36 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  if (points.length === 0) {
    return (
      <div className="rounded border border-neutral-200 bg-white px-3 py-2 text-xs text-neutral-500">
        No chart data
      </div>
    );
  }

  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const spanX = maxX - minX || 1;
  const spanY = maxY - minY || 1;

  function sx(x: number) {
    return pad.left + ((x - minX) / spanX) * innerW;
  }
  function sy(y: number) {
    return pad.top + innerH - ((y - minY) / spanY) * innerH;
  }

  return (
    <div
      className="mt-2 overflow-hidden rounded border border-neutral-200 bg-white"
      data-test="evi-chart"
    >
      <div className="border-b border-neutral-100 px-2.5 py-1.5 text-[11px] font-medium text-neutral-700">
        {title}
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="h-auto w-full" role="img">
        <title>{title}</title>
        <line
          x1={pad.left}
          y1={pad.top + innerH}
          x2={pad.left + innerW}
          y2={pad.top + innerH}
          stroke="#e5e7eb"
        />
        <line
          x1={pad.left}
          y1={pad.top}
          x2={pad.left}
          y2={pad.top + innerH}
          stroke="#e5e7eb"
        />
        <text
          x={pad.left + innerW / 2}
          y={height - 6}
          textAnchor="middle"
          className="fill-neutral-400"
          fontSize="9"
        >
          {xLabel}
        </text>
        <text
          x={10}
          y={pad.top + innerH / 2}
          textAnchor="middle"
          transform={`rotate(-90 10 ${pad.top + innerH / 2})`}
          className="fill-neutral-400"
          fontSize="9"
        >
          {yLabel}
        </text>
        {kind === "bar"
          ? points.map((point, index) => {
              const x = sx(point.x);
              const y = sy(point.y);
              const base = sy(Math.min(0, minY));
              const barW = Math.max(4, innerW / Math.max(points.length * 1.4, 1));
              return (
                <rect
                  key={`${point.x}-${index}`}
                  x={x - barW / 2}
                  y={Math.min(y, base)}
                  width={barW}
                  height={Math.max(1, Math.abs(base - y))}
                  fill={point.color ?? "#0ea5e9"}
                  opacity={0.85}
                >
                  {point.label ? <title>{point.label}</title> : null}
                </rect>
              );
            })
          : points.map((point, index) => (
              <circle
                key={`${point.x}-${point.y}-${index}`}
                cx={sx(point.x)}
                cy={sy(point.y)}
                r={3.5}
                fill={point.color ?? "#f97316"}
                stroke="#fff"
                strokeWidth={1}
              >
                {point.label ? <title>{point.label}</title> : null}
              </circle>
            ))}
      </svg>
    </div>
  );
}
