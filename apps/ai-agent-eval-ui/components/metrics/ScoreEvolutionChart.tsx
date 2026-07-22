"use client";

const WIDTH = 640;
const HEIGHT = 160;
const PAD_LEFT = 36;
const PAD_RIGHT = 12;
const PAD_TOP = 12;
const PAD_BOTTOM = 20;

/**
 * Cumulative running-average score by case order, for a run that hasn't
 * finished (or was killed before finishing). Shown instead of a single final
 * score, which would misrepresent a partial run as a comparable result —
 * see the fine-grained SQL metrics / run-completeness work this pairs with.
 */
export function ScoreEvolutionChart({
  scores,
  color = "#9A6B1E",
}: {
  scores: number[];
  color?: string;
}) {
  if (scores.length === 0) {
    return <p className="text-sm text-text-secondary">No cases scored yet.</p>;
  }

  const running = scores.reduce<number[]>((acc, score, index) => {
    const priorSum = index === 0 ? 0 : acc[index - 1]! * index;
    acc.push((priorSum + score) / (index + 1));
    return acc;
  }, []);

  const innerWidth = WIDTH - PAD_LEFT - PAD_RIGHT;
  const innerHeight = HEIGHT - PAD_TOP - PAD_BOTTOM;
  const xFor = (index: number) =>
    PAD_LEFT + (running.length === 1 ? innerWidth / 2 : (innerWidth * index) / (running.length - 1));
  const yFor = (value: number) => PAD_TOP + innerHeight * (1 - Math.max(0, Math.min(1, value)));

  const linePoints = running.map((value, index) => `${xFor(index).toFixed(1)},${yFor(value).toFixed(1)}`);
  const areaPoints = [
    `${xFor(0).toFixed(1)},${(PAD_TOP + innerHeight).toFixed(1)}`,
    ...linePoints,
    `${xFor(running.length - 1).toFixed(1)},${(PAD_TOP + innerHeight).toFixed(1)}`,
  ];
  const latest = running[running.length - 1]!;
  const latestX = xFor(running.length - 1);
  const latestY = yFor(latest);

  return (
    <div>
      <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} className="h-32 w-full" role="img" aria-label="Running average score by case order">
        {[0, 0.25, 0.5, 0.75, 1].map((value) => (
          <line
            key={value}
            x1={PAD_LEFT}
            x2={WIDTH - PAD_RIGHT}
            y1={yFor(value)}
            y2={yFor(value)}
            stroke="#E7E5E0"
            strokeWidth={1}
            strokeDasharray={value === 0 ? undefined : "3,3"}
          />
        ))}
        {[0, 0.25, 0.5, 0.75, 1].map((value) => (
          <text key={value} x={PAD_LEFT - 6} y={yFor(value)} textAnchor="end" dominantBaseline="middle" fontSize={9} fill="#A6A39C">
            {Math.round(value * 100)}
          </text>
        ))}

        <polygon points={areaPoints.join(" ")} fill={color} fillOpacity={0.12} stroke="none" />
        <polyline points={linePoints.join(" ")} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
        <circle cx={latestX} cy={latestY} r={4} fill={color} stroke="#ffffff" strokeWidth={1.5} />

        <text x={PAD_LEFT} y={HEIGHT - 4} fontSize={9} fill="#A6A39C">
          case 1
        </text>
        <text x={WIDTH - PAD_RIGHT} y={HEIGHT - 4} textAnchor="end" fontSize={9} fill="#A6A39C">
          case {running.length}
        </text>
      </svg>
      <p className="mt-1 text-xs text-text-secondary">
        Running average score after each case completed so far — not a final result.
      </p>
    </div>
  );
}
