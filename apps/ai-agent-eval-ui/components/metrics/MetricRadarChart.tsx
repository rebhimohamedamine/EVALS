"use client";

import { cn } from "@/lib/utils";

export type RadarAxis = {
  key: string;
  label: string;
};

type Point = { x: number; y: number };

function polarPoint(center: number, radius: number, angleDeg: number): Point {
  const rad = ((angleDeg - 90) * Math.PI) / 180;
  return { x: center + radius * Math.cos(rad), y: center + radius * Math.sin(rad) };
}

function ringPoints(center: number, radius: number, count: number): string {
  return Array.from({ length: count }, (_, i) => {
    const point = polarPoint(center, radius, (360 / count) * i);
    return `${point.x.toFixed(1)},${point.y.toFixed(1)}`;
  }).join(" ");
}

// SIZE/CENTER/RADIUS leave a wide label margin (label ring sits at
// RADIUS + LABEL_OFFSET, ~120+ units short of each edge) — sized for full
// metric names like "Query Decomposition Score" wrapped into lines via
// splitLabel PLUS a trailing value line ("60%"), verified against all six
// sql-fine-grained axis labels so none of their wrapped lines fall outside
// the viewBox (SVG's default overflow is hidden, so anything outside it
// doesn't just look clipped — it's gone).
const SIZE = 580;
const CENTER = SIZE / 2;
const RADIUS = 150;
const RINGS = 4;
const LABEL_OFFSET = 32;
const LABEL_LINE_HEIGHT = 11;
const LABEL_MAX_LINE_LENGTH = 11;
const SCALE_LABELS = [25, 50, 75, 100];

// SVG text doesn't wrap on its own, so long labels have to be pre-broken
// into lines at word boundaries — greedily fills each line up to
// LABEL_MAX_LINE_LENGTH chars rather than splitting once in the middle, so
// a label with 3+ words (e.g. "Query Decomposition Score") wraps to three
// short lines instead of one short line + one still-too-long line.
function splitLabel(label: string): string[] {
  const words = label.split(" ");
  if (words.length === 1) return [label];
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && next.length > LABEL_MAX_LINE_LENGTH) {
      lines.push(current);
      current = word;
    } else {
      current = next;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Hand-rolled SVG radar chart, matching this app's existing chart style
 * (TrendChart / ScoreByVersionChart — computed SVG, no charting dependency).
 * A null value renders as an unfilled ring + dashed edges on its two spokes
 * ("not applicable", e.g. query_decomposition_score with no annotation) —
 * it is never plotted as 0, which would misrepresent it as a measured failure.
 */
export function MetricRadarChart({
  axes,
  values,
  color = "#1F4B4A",
  hoveredKey = null,
  onHoverAxis,
  className,
}: {
  axes: RadarAxis[];
  values: Record<string, number | null>;
  color?: string;
  hoveredKey?: string | null;
  onHoverAxis?: (key: string | null) => void;
  /** Overrides the default (large) display size — pass a smaller max-w-*
   *  for compact contexts like the per-case radar in an expanded table row. */
  className?: string;
}) {
  const count = axes.length;
  const vertices = axes.map((axis, index) => {
    const raw = values[axis.key] ?? null;
    const radius = raw === null ? RADIUS * 0.08 : RADIUS * Math.max(0, Math.min(1, raw));
    return { axis, raw, ...polarPoint(CENTER, radius, (360 / count) * index) };
  });

  return (
    <svg
      viewBox={`0 0 ${SIZE} ${SIZE}`}
      className={className ?? "h-full w-full max-w-[560px]"}
      role="img"
      aria-label="Fine-grained metric radar chart"
    >
      {Array.from({ length: RINGS }, (_, ringIndex) => {
        const ring = ringIndex + 1;
        return (
          <polygon
            key={ring}
            points={ringPoints(CENTER, RADIUS * (ring / RINGS), count)}
            fill="none"
            stroke="#E7E5E0"
            strokeWidth={ring === RINGS ? 1.1 : 0.6}
          />
        );
      })}

      {/* 0-100 scale reference along the top (first axis) spoke */}
      {SCALE_LABELS.map((value) => (
        <text
          key={value}
          x={CENTER + 4}
          y={CENTER - (RADIUS * value) / 100}
          fontSize={8}
          fill="#A6A39C"
          textAnchor="start"
        >
          {value}
        </text>
      ))}

      {axes.map((axis, index) => {
        const angle = (360 / count) * index;
        const outer = polarPoint(CENTER, RADIUS, angle);
        const isNa = values[axis.key] == null;
        return (
          <line
            key={axis.key}
            x1={CENTER}
            y1={CENTER}
            x2={outer.x}
            y2={outer.y}
            stroke="#E7E5E0"
            strokeWidth={0.8}
            strokeDasharray={isNa ? "2,2" : undefined}
          />
        );
      })}

      <polygon
        points={vertices.map((v) => `${v.x.toFixed(1)},${v.y.toFixed(1)}`).join(" ")}
        fill={color}
        fillOpacity={0.16}
        stroke="none"
      />
      {vertices.map((vertex, index) => {
        const next = vertices[(index + 1) % vertices.length]!;
        const edgeIsNa = vertex.raw === null || next.raw === null;
        return (
          <line
            key={vertex.axis.key}
            x1={vertex.x}
            y1={vertex.y}
            x2={next.x}
            y2={next.y}
            stroke={color}
            strokeWidth={2}
            strokeLinecap="round"
            strokeDasharray={edgeIsNa ? "4,3" : undefined}
          />
        );
      })}

      {axes.map((axis, index) => {
        const angle = (360 / count) * index;
        const labelPoint = polarPoint(CENTER, RADIUS + LABEL_OFFSET, angle);
        const anchor = labelPoint.x > CENTER + 4 ? "start" : labelPoint.x < CENTER - 4 ? "end" : "middle";
        const direction =
          labelPoint.y < CENTER - RADIUS * 0.6
            ? "above"
            : labelPoint.y > CENTER + RADIUS * 0.6
              ? "below"
              : "center";
        const isHovered = hoveredKey === axis.key;
        const raw = values[axis.key] ?? null;
        // Every axis label carries its live value, not just the metric name
        // — appended as its own (bolder, accent-colored) trailing line.
        const valueLine = raw === null ? "—" : `${Math.round(raw * 100)}%`;
        const lines = [...splitLabel(axis.label), valueLine];
        const blockHeight = lines.length * LABEL_LINE_HEIGHT;
        const startY =
          direction === "above"
            ? labelPoint.y - blockHeight + LABEL_LINE_HEIGHT
            : direction === "below"
              ? labelPoint.y
              : labelPoint.y - blockHeight / 2 + LABEL_LINE_HEIGHT / 2;
        return (
          <g key={axis.key}>
            {lines.map((line, lineIndex) => {
              const isValueLine = lineIndex === lines.length - 1;
              return (
                <text
                  key={lineIndex}
                  x={labelPoint.x}
                  y={startY + lineIndex * LABEL_LINE_HEIGHT}
                  textAnchor={anchor}
                  dominantBaseline="middle"
                  fontSize={isValueLine ? 11 : 9}
                  fontWeight={isValueLine || isHovered ? 700 : 600}
                  fill={isValueLine ? color : isHovered ? color : "#6E6C66"}
                >
                  {line}
                </text>
              );
            })}
          </g>
        );
      })}

      {vertices.map((vertex) => {
        const isHovered = hoveredKey === vertex.axis.key;
        return (
          <g
            key={vertex.axis.key}
            onMouseEnter={() => onHoverAxis?.(vertex.axis.key)}
            onMouseLeave={() => onHoverAxis?.(null)}
            className={onHoverAxis ? "cursor-pointer" : undefined}
          >
            <circle cx={vertex.x} cy={vertex.y} r={10} fill="transparent" />
            {vertex.raw === null ? (
              <circle
                cx={vertex.x}
                cy={vertex.y}
                r={3.4}
                fill="none"
                stroke="#A6A39C"
                strokeWidth={1.3}
                strokeDasharray="1.5,1.5"
              />
            ) : (
              <>
                <circle
                  cx={vertex.x}
                  cy={vertex.y}
                  r={isHovered ? 4.2 : 3.2}
                  fill={color}
                  stroke="#ffffff"
                  strokeWidth={1.2}
                />
                <text
                  x={vertex.x}
                  y={vertex.y - 8}
                  textAnchor="middle"
                  fontSize={8}
                  fontWeight={700}
                  fill={color}
                  className={cn(isHovered && "font-bold")}
                >
                  {Math.round(vertex.raw * 100)}
                </text>
              </>
            )}
          </g>
        );
      })}
    </svg>
  );
}
