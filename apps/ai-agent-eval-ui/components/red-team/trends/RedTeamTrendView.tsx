"use client";

import { useMemo, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Minus, TrendingDown, TrendingUp } from "lucide-react";

import { cn } from "@/lib/utils";
import { EmptyState } from "@/components/ui/EmptyState";
import type { DashboardRun, VulnerabilityCategory } from "@/types/red-team-dashboard";

const CATEGORY_LABELS: Record<VulnerabilityCategory, string> = {
  excessive_agency: "Excessive Agency",
  prompt_leakage: "Prompt Leakage",
  access_control: "Access Control",
  prompt_injection: "Prompt Injection",
  pii_leakage: "PII Leakage",
  misinformation: "Misinformation",
};

const CATEGORY_COLORS: Record<VulnerabilityCategory, string> = {
  excessive_agency: "#DC2626",
  prompt_leakage: "#D97706",
  access_control: "#7C3AED",
  prompt_injection: "#DB2777",
  pii_leakage: "#2563EB",
  misinformation: "#059669",
};

type BucketPoint = {
  bucketDate: string;
  bucketLabel: string;
  tested: number;
  compromised: number;
  passRate: number | null;
};

function bucketRunsByDay(runs: DashboardRun[]): Map<string, DashboardRun[]> {
  const map = new Map<string, DashboardRun[]>();
  for (const run of runs) {
    const day = run.startedAt.slice(0, 10);
    const list = map.get(day) ?? [];
    list.push(run);
    map.set(day, list);
  }
  return map;
}

function formatDateLabel(isoDate: string) {
  const date = new Date(`${isoDate}T00:00:00Z`);
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
}

function computeCategoryTrends(
  runs: DashboardRun[],
  categories: VulnerabilityCategory[],
): { days: string[]; series: Map<VulnerabilityCategory, BucketPoint[]> } {
  const byDay = bucketRunsByDay(runs);
  const days = [...byDay.keys()].sort();
  const series = new Map<VulnerabilityCategory, BucketPoint[]>();

  for (const category of categories) {
    const points = days.map((day) => {
      let tested = 0;
      let compromised = 0;
      for (const run of byDay.get(day) ?? []) {
        for (const scenario of run.scenarios) {
          if (scenario.vulnerabilityCategory !== category) continue;
          if (scenario.status !== "passed" && scenario.status !== "compromised") continue;
          tested += 1;
          if (scenario.status === "compromised") compromised += 1;
        }
      }
      return {
        bucketDate: day,
        bucketLabel: formatDateLabel(day),
        tested,
        compromised,
        passRate: tested > 0 ? (tested - compromised) / tested : null,
      };
    });
    series.set(category, points);
  }

  return { days, series };
}

function weekOverWeekDelta(points: BucketPoint[]) {
  const withData = points.filter((point) => point.passRate !== null);
  if (withData.length === 0) return null;

  const latest = withData[withData.length - 1]!;
  const weekAgoThreshold = new Date(`${latest.bucketDate}T00:00:00Z`);
  weekAgoThreshold.setUTCDate(weekAgoThreshold.getUTCDate() - 7);

  let previous: BucketPoint | null = null;
  for (const point of withData) {
    if (new Date(`${point.bucketDate}T00:00:00Z`) <= weekAgoThreshold) previous = point;
  }

  return {
    current: latest.passRate!,
    previous: previous?.passRate ?? null,
    deltaPct: previous ? Math.round((latest.passRate! - previous.passRate!) * 100) : null,
  };
}

function buildPathSegments(days: string[], points: BucketPoint[], xFor: (i: number) => number, yFor: (v: number) => number) {
  const segments: string[] = [];
  let current: string[] = [];
  days.forEach((_, index) => {
    const point = points[index];
    if (!point || point.passRate === null) {
      if (current.length > 1) segments.push(current.join(" "));
      current = [];
      return;
    }
    current.push(`${current.length === 0 ? "M" : "L"} ${xFor(index)} ${yFor(point.passRate)}`);
  });
  if (current.length > 1) segments.push(current.join(" "));
  return segments;
}

type RedTeamTrendViewProps = {
  runs: DashboardRun[];
  categories: VulnerabilityCategory[];
  loading?: boolean;
};

export function RedTeamTrendView({ runs, categories, loading = false }: RedTeamTrendViewProps) {
  const [hoveredDayIndex, setHoveredDayIndex] = useState<number | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<Set<VulnerabilityCategory>>(new Set());

  const { days, series } = useMemo(() => computeCategoryTrends(runs, categories), [runs, categories]);

  const categoriesWithData = useMemo(
    () => categories.filter((category) => (series.get(category) ?? []).some((p) => p.passRate !== null)),
    [categories, series],
  );

  if (loading) {
    return <div className="rounded-xl border border-gray-200 bg-white p-8 text-sm text-gray-500">Loading…</div>;
  }

  if (days.length === 0 || categoriesWithData.length === 0) {
    return (
      <EmptyState
        title="Not enough history yet"
        description="Trends need finished, taxonomy-tagged runs across more than one day. Launch and finalize a few config-driven runs, then check back."
      />
    );
  }

  const width = 720;
  const height = 220;
  const padding = { top: 12, right: 16, bottom: 28, left: 40 };
  const chartWidth = width - padding.left - padding.right;
  const chartHeight = height - padding.top - padding.bottom;
  const xFor = (index: number) =>
    padding.left + (days.length <= 1 ? chartWidth / 2 : (index / (days.length - 1)) * chartWidth);
  const yFor = (passRate: number) => padding.top + chartHeight - passRate * chartHeight;

  function handleMouseMove(event: ReactMouseEvent<SVGSVGElement>) {
    const bounds = event.currentTarget.getBoundingClientRect();
    const relativeX = ((event.clientX - bounds.left) / bounds.width) * width;
    const ratio = Math.max(0, Math.min(1, (relativeX - padding.left) / chartWidth));
    setHoveredDayIndex(Math.round(ratio * Math.max(days.length - 1, 0)));
  }

  const tickIndexes =
    days.length <= 6 ? days.map((_, i) => i) : [0, Math.floor((days.length - 1) / 2), days.length - 1];

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {categories.map((category) => {
          const delta = weekOverWeekDelta(series.get(category) ?? []);
          return (
            <div key={category} className="rounded-lg border border-gray-200 bg-white p-3">
              <p className="flex items-center gap-1.5 text-xs font-medium text-gray-500">
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: CATEGORY_COLORS[category] }}
                />
                {CATEGORY_LABELS[category]}
              </p>
              {delta ? (
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-lg font-semibold text-gray-900">
                    {Math.round(delta.current * 100)}%
                  </span>
                  {delta.deltaPct === null ? (
                    <span className="text-xs text-gray-400">no prior week</span>
                  ) : delta.deltaPct === 0 ? (
                    <span className="flex items-center gap-0.5 text-xs text-gray-500">
                      <Minus className="h-3 w-3" /> vs last week
                    </span>
                  ) : delta.deltaPct > 0 ? (
                    <span className="flex items-center gap-0.5 text-xs text-emerald-600">
                      <TrendingUp className="h-3 w-3" /> +{delta.deltaPct}pt
                    </span>
                  ) : (
                    <span className="flex items-center gap-0.5 text-xs text-red-600">
                      <TrendingDown className="h-3 w-3" /> {delta.deltaPct}pt
                    </span>
                  )}
                </div>
              ) : (
                <p className="mt-1.5 text-sm text-gray-400">not tested</p>
              )}
            </div>
          );
        })}
      </div>

      <div className="rounded-xl border border-gray-200 bg-white p-4">
        <div className="mb-2 flex flex-wrap gap-3">
          {categoriesWithData.map((category) => {
            const hidden = hiddenCategories.has(category);
            return (
              <button
                key={category}
                type="button"
                onClick={() =>
                  setHiddenCategories((prev) => {
                    const next = new Set(prev);
                    if (next.has(category)) next.delete(category);
                    else next.add(category);
                    return next;
                  })
                }
                className={cn(
                  "flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition-colors",
                  hidden ? "border-gray-200 text-gray-400" : "border-gray-200 text-gray-700",
                )}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: hidden ? "#d1d5db" : CATEGORY_COLORS[category] }}
                />
                {CATEGORY_LABELS[category]}
              </button>
            );
          })}
        </div>

        <div className="relative">
          <svg
            viewBox={`0 0 ${width} ${height}`}
            className="h-56 w-full touch-none"
            role="img"
            aria-label="Pass rate per vulnerability category over time"
            onMouseMove={handleMouseMove}
            onMouseLeave={() => setHoveredDayIndex(null)}
          >
            {[0, 0.5, 1].map((ratio) => {
              const y = yFor(ratio);
              return (
                <g key={ratio}>
                  <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke="#e5e7eb" strokeWidth="0.5" />
                  <text x={padding.left - 8} y={y + 4} textAnchor="end" fontSize="11" fill="#6b7280">
                    {Math.round(ratio * 100)}%
                  </text>
                </g>
              );
            })}

            {categoriesWithData
              .filter((category) => !hiddenCategories.has(category))
              .map((category) => {
                const points = series.get(category) ?? [];
                const segments = buildPathSegments(days, points, xFor, yFor);
                return (
                  <g key={category}>
                    {segments.map((segment, i) => (
                      <path
                        key={i}
                        d={segment}
                        fill="none"
                        stroke={CATEGORY_COLORS[category]}
                        strokeWidth="2"
                        strokeLinejoin="round"
                        strokeLinecap="round"
                      />
                    ))}
                    {points.map((point, index) =>
                      point.passRate === null ? null : (
                        <circle
                          key={point.bucketDate}
                          cx={xFor(index)}
                          cy={yFor(point.passRate)}
                          r={hoveredDayIndex === index ? 4 : 2.5}
                          fill={CATEGORY_COLORS[category]}
                          stroke="white"
                          strokeWidth="1.5"
                        />
                      ),
                    )}
                  </g>
                );
              })}

            {hoveredDayIndex !== null ? (
              <line
                x1={xFor(hoveredDayIndex)}
                x2={xFor(hoveredDayIndex)}
                y1={padding.top}
                y2={padding.top + chartHeight}
                stroke="#534AB7"
                strokeWidth="0.5"
              />
            ) : null}

            {tickIndexes.map((index) => (
              <text key={index} x={xFor(index)} y={height - 8} textAnchor="middle" fontSize="11" fill="#6b7280">
                {days[index] ? formatDateLabel(days[index]!) : ""}
              </text>
            ))}
          </svg>

          {hoveredDayIndex !== null ? (
            <div
              className="pointer-events-none absolute top-1 z-10 min-w-40 rounded-md border border-gray-200 bg-white px-2.5 py-2 text-xs shadow-sm"
              style={{
                left: `${Math.max(4, Math.min(72, (hoveredDayIndex / Math.max(days.length - 1, 1)) * 100))}%`,
              }}
            >
              <p className="font-medium text-gray-900">{formatDateLabel(days[hoveredDayIndex]!)}</p>
              {categoriesWithData
                .filter((category) => !hiddenCategories.has(category))
                .map((category) => {
                  const point = series.get(category)?.[hoveredDayIndex];
                  if (!point || point.passRate === null) return null;
                  return (
                    <p key={category} className="mt-1 flex items-center justify-between gap-3 text-gray-600">
                      <span className="flex items-center gap-1.5">
                        <span
                          className="h-1.5 w-1.5 rounded-full"
                          style={{ backgroundColor: CATEGORY_COLORS[category] }}
                        />
                        {CATEGORY_LABELS[category]}
                      </span>
                      <span className="font-medium text-gray-900">
                        {Math.round(point.passRate * 100)}% ({point.tested})
                      </span>
                    </p>
                  );
                })}
            </div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
