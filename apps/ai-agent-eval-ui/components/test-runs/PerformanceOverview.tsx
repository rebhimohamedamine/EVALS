"use client";

import { useMemo } from "react";
import {
  Bar,
  BarChart,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { cn } from "@/lib/utils";
import type { TestRunSeries, TestRunVersion } from "@/types/evaluation-run-series";
import {
  SCORE_BUCKETS,
  formatPercent,
  formatRangeLabel,
  runTypeLabel,
  scoreColor,
  scoreTextColor,
  type DatePreset,
} from "@/components/test-runs/test-runs-format";

type VisibleSeries = TestRunSeries & { visibleVersions: TestRunVersion[] };

export function PerformanceOverview({
  series,
  datePreset,
}: {
  series: VisibleSeries[];
  datePreset: DatePreset;
}) {
  const versions = useMemo(
    () => series.flatMap((item) => item.visibleVersions),
    [series],
  );

  const summary = useMemo(() => {
    const runCount = versions.length;
    const avgScore =
      runCount === 0
        ? 0
        : versions.reduce((sum, version) => sum + version.avgScore, 0) / runCount;
    const passRate =
      runCount === 0
        ? 0
        : versions.reduce((sum, version) => sum + version.passRate, 0) / runCount;
    const versionTags = new Set(
      versions.map(
        (version) =>
          version.model?.trim() || version.agentVersion?.trim() || "unknown",
      ),
    );
    return {
      avgScore,
      runCount,
      modelCount: versionTags.size,
      passRate,
      rangeLabel: formatRangeLabel(datePreset),
    };
  }, [datePreset, versions]);

  const scoreDistribution = useMemo(() => {
    const counts = SCORE_BUCKETS.map((bucket) => ({
      name: bucket.label,
      value: 0,
      color: bucket.color,
    }));
    for (const version of versions) {
      const bucket = SCORE_BUCKETS.find((item) => {
        const aboveMin = version.avgScore >= item.min;
        const belowMax = item.max === undefined || version.avgScore < item.max;
        return aboveMin && belowMax;
      });
      if (!bucket) continue;
      const row = counts.find((item) => item.name === bucket.label);
      if (row) row.value += 1;
    }
    return counts.filter((item) => item.value > 0);
  }, [versions]);

  const scoresByType = useMemo(() => {
    const groups = new Map<string, { total: number; count: number }>();
    for (const item of series) {
      const label = runTypeLabel(item);
      for (const version of item.visibleVersions) {
        const current = groups.get(label) ?? { total: 0, count: 0 };
        current.total += version.avgScore;
        current.count += 1;
        groups.set(label, current);
      }
    }
    return Array.from(groups.entries())
      .map(([name, value]) => ({
        name,
        score: value.count > 0 ? Math.round((value.total / value.count) * 100) : 0,
      }))
      .sort((left, right) => right.score - left.score);
  }, [series]);

  const topModels = useMemo(() => {
    const groups = new Map<string, { total: number; count: number }>();
    for (const version of versions) {
      const key =
        version.model?.trim() || version.agentVersion?.trim() || "unknown";
      const current = groups.get(key) ?? { total: 0, count: 0 };
      current.total += version.avgScore;
      current.count += 1;
      groups.set(key, current);
    }
    return Array.from(groups.entries())
      .map(([name, value]) => ({
        name,
        score: value.count > 0 ? value.total / value.count : 0,
        count: value.count,
      }))
      .sort((left, right) => right.score - left.score)
      .slice(0, 5);
  }, [versions]);

  const outcomes = useMemo(() => {
    let passed = 0;
    let failed = 0;
    let error = 0;
    let skipped = 0;
    for (const version of versions) {
      passed += version.passedCases;
      failed += version.failedCases;
      const remaining = Math.max(
        0,
        version.totalCases - version.passedCases - version.failedCases,
      );
      if (version.status === "failed" || version.status === "error") {
        error += remaining;
      } else {
        skipped += remaining;
      }
    }
    const total = passed + failed + error + skipped;
    return [
      { name: "Passed", value: passed, color: "#10B981" },
      { name: "Failed", value: failed, color: "#EF4444" },
      { name: "Error", value: error, color: "#F59E0B" },
      { name: "Skipped", value: skipped, color: "#9CA3AF" },
    ]
      .filter((item) => item.value > 0)
      .map((item) => ({
        ...item,
        pct: total > 0 ? Math.round((item.value / total) * 100) : 0,
      }));
  }, [versions]);

  if (versions.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center rounded-xl border border-gray-200 bg-white text-sm text-gray-500">
        No test runs match the current filters.
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {[
          {
            label: "AVG SCORE",
            value: formatPercent(summary.avgScore),
            tone: scoreTextColor(summary.avgScore),
          },
          { label: "TEST RUNS", value: String(summary.runCount), tone: "text-gray-950" },
          { label: "MODELS", value: String(summary.modelCount), tone: "text-gray-950" },
          {
            label: "PASS RATE",
            value: formatPercent(summary.passRate),
            tone: scoreTextColor(summary.passRate),
          },
          { label: "TIME RANGE", value: summary.rangeLabel, tone: "text-gray-950" },
        ].map((card) => (
          <article
            key={card.label}
            className="rounded-xl border border-gray-200 bg-white px-4 py-3 shadow-sm"
          >
            <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500">
              {card.label}
            </p>
            <p className={cn("mt-1 text-2xl font-semibold tabular-nums", card.tone)}>
              {card.value}
            </p>
          </article>
        ))}
      </div>

      <div className="grid gap-3 lg:grid-cols-4">
        <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-950">Score distribution</h3>
          <div className="mt-2 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={scoreDistribution}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={42}
                  outerRadius={68}
                  paddingAngle={2}
                >
                  {scoreDistribution.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 space-y-1">
            {scoreDistribution.map((entry) => (
              <div
                key={entry.name}
                className="flex items-center justify-between text-xs text-gray-600"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: entry.color }}
                  />
                  {entry.name}
                </span>
                <span className="font-medium text-gray-900">{entry.value}</span>
              </div>
            ))}
          </div>
        </article>

        <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-950">Scores by test type</h3>
          <div className="mt-2 h-52">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={scoresByType} layout="vertical" margin={{ left: 8, right: 8 }}>
                <XAxis type="number" domain={[0, 100]} tick={{ fontSize: 11, fill: "#9CA3AF" }} />
                <YAxis
                  type="category"
                  dataKey="name"
                  width={88}
                  tick={{ fontSize: 11, fill: "#6B7280" }}
                />
                <Tooltip formatter={(value) => [`${value}%`, "Avg score"]} />
                <Bar dataKey="score" fill="#3B82F6" radius={[0, 4, 4, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </article>

        <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-950">Top models</h3>
          <p className="text-xs text-gray-500">By average score</p>
          <div className="mt-3 space-y-2.5">
            {topModels.map((model, index) => (
              <div key={model.name} className="flex items-center gap-2">
                <span className="w-4 text-xs font-medium text-gray-400">{index + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-2">
                    <p className="truncate text-sm font-medium text-gray-900">{model.name}</p>
                    <p className={cn("text-sm font-semibold", scoreTextColor(model.score))}>
                      {formatPercent(model.score)}
                    </p>
                  </div>
                  <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-gray-100">
                    <div
                      className={cn("h-full rounded-full", scoreColor(model.score))}
                      style={{ width: `${Math.max(4, model.score * 100)}%` }}
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>
        </article>

        <article className="rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
          <h3 className="text-sm font-semibold text-gray-950">Outcome breakdown</h3>
          <div className="mt-2 h-44">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={outcomes}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={42}
                  outerRadius={68}
                  paddingAngle={2}
                >
                  {outcomes.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="mt-1 space-y-1">
            {outcomes.map((entry) => (
              <div
                key={entry.name}
                className="flex items-center justify-between text-xs text-gray-600"
              >
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className="h-2 w-2 rounded-full"
                    style={{ backgroundColor: entry.color }}
                  />
                  {entry.name}
                </span>
                <span className="font-medium text-gray-900">{entry.pct}%</span>
              </div>
            ))}
          </div>
        </article>
      </div>
    </div>
  );
}
