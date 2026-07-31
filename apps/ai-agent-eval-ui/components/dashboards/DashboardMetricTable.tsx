"use client";

import { useEffect, useState } from "react";

import {
  loadDashboardMetricSeries,
  parseMetricLookup,
  type MetricSeriesResult,
} from "@/lib/dashboard-metric-data";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import type {
  DashboardAggregation,
  DashboardAnalysisMode,
} from "@/types/dashboard-record";

type DashboardMetricTableProps = {
  title: string;
  metricId: string;
  metricName: string;
  aggregation?: DashboardAggregation;
  analysisMode: DashboardAnalysisMode;
  projects: Array<{ projectId: string; name: string }>;
};

export function DashboardMetricTable({
  title,
  metricId,
  metricName,
  aggregation = "average",
  analysisMode,
  projects,
}: DashboardMetricTableProps) {
  const [result, setResult] = useState<MetricSeriesResult | null>(null);
  const [loading, setLoading] = useState(true);
  const projectSignature = projects.map((item) => `${item.projectId}:${item.name}`).join("|");

  useEffect(() => {
    let cancelled = false;
    const lookup = parseMetricLookup(metricId, metricName);
    const selected = projectSignature
      .split("|")
      .filter(Boolean)
      .map((entry) => {
        const [projectId, ...nameParts] = entry.split(":");
        return { projectId, name: nameParts.join(":") || projectId };
      });

    setLoading(true);
    void loadDashboardMetricSeries({
      projects: selected,
      metricKey: lookup.metricKey,
      metricName,
      level: lookup.level,
      aggregation,
      analysisMode,
    })
      .then((next) => {
        if (!cancelled) {
          setResult(next);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setResult({
            points: [],
            summary: null,
            seriesKeys: [],
            seriesSummaries: {},
            source: "empty",
            detail: "Failed to load metric values.",
          });
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [aggregation, analysisMode, metricId, metricName, projectSignature]);

  const rows =
    analysisMode === "combine"
      ? [
          {
            label: "All selected projects",
            value: result?.summary ?? null,
          },
        ]
      : projects.map((project) => ({
          label: project.name,
          value: result?.seriesSummaries[project.name] ?? null,
        }));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white">
      <div className="shrink-0 border-b border-gray-200 px-4 py-3 pr-10">
        <h3 className="text-sm font-semibold text-gray-950">{title}</h3>
        <p className="mt-0.5 text-xs text-gray-500">
          {metricName} · {analysisMode === "compare" ? "Compare" : "Aggregate"} ·{" "}
          {aggregation.toUpperCase()}
        </p>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {loading ? (
          <p className="p-4 text-sm text-gray-500">Loading metric values…</p>
        ) : result?.source === "empty" ? (
          <p className="p-4 text-sm text-gray-500">{result.detail ?? "No data"}</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="h-10 hover:bg-white">
                <TableHead className="h-10 px-4">
                  {analysisMode === "compare" ? "Project" : "Scope"}
                </TableHead>
                <TableHead className="h-10 px-4">{metricName}</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => (
                <TableRow key={row.label}>
                  <TableCell className="px-4 text-[13px] text-gray-700">{row.label}</TableCell>
                  <TableCell className="px-4 font-medium text-gray-900">
                    {row.value === null ? "—" : row.value.toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </div>
  );
}
