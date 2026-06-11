"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";

import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { DashboardMetricItem } from "@/types/observability";

interface MetricsTableProps {
  metrics: DashboardMetricItem[];
  allLevels: string[];
  allTypes: string[];
}

function renderOwner(metric: DashboardMetricItem) {
  if (!metric.owner && !metric.ownerInitials) {
    return <span className="text-sm text-gray-400">-</span>;
  }

  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-violet-100 text-xs font-semibold text-violet-700">
        {metric.ownerInitials ?? "?"}
      </span>
      <span className="text-sm text-gray-700">{metric.owner ?? "Unknown"}</span>
    </div>
  );
}

function formatMetricDate(value: string | null) {
  if (!value) {
    return "-";
  }

  const timestamp = Date.parse(value);
  if (Number.isNaN(timestamp)) {
    return value;
  }

  return new Date(timestamp).toLocaleDateString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "2-digit",
  });
}

export function MetricsTable({ metrics, allLevels, allTypes }: MetricsTableProps) {
  const searchParams = useSearchParams();

  const selectedMetricParam = searchParams?.get("metric");
  const selectedMetric = metrics.find(
    (metric) => metric.id === selectedMetricParam || metric.name === selectedMetricParam
  ) ?? null;

  const selectedLevels = searchParams?.getAll("level") ?? [];
  const selectedTypes = searchParams?.getAll("type") ?? [];

  const filteredMetrics = metrics.filter((metric) => {
    if (selectedLevels.length > 0 && !selectedLevels.includes(metric.level)) {
      return false;
    }
    if (selectedTypes.length > 0 && !selectedTypes.includes(metric.type)) {
      return false;
    }
    return true;
  });

  const currentLevel = searchParams?.get("level") ?? "";
  const currentType = searchParams?.get("type") ?? "";

  const updateFilter = (key: string, value: string) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    if (value) {
      params.set(key, value);
    } else {
      params.delete(key);
    }
    window.location.href = `/dashboard/metrics${params.toString() ? "?" + params.toString() : ""}`;
  };

  return (
    <>
      <div className="flex flex-wrap gap-3">
        <label className="relative min-w-[160px]">
          <span className="sr-only">Filter by level</span>
          <select
            value={currentLevel}
            onChange={(e) => updateFilter("level", e.target.value)}
            className="h-10 w-full appearance-none rounded-xl border border-gray-200 bg-gray-50 pl-3 pr-8 text-sm font-medium text-gray-800"
          >
            <option value="">All Levels</option>
            {allLevels.map((level) => (
              <option key={level} value={level}>
                {level}
              </option>
            ))}
          </select>
        </label>

        <label className="relative min-w-[160px]">
          <span className="sr-only">Filter by type</span>
          <select
            value={currentType}
            onChange={(e) => updateFilter("type", e.target.value)}
            className="h-10 w-full appearance-none rounded-xl border border-gray-200 bg-gray-50 pl-3 pr-8 text-sm font-medium text-gray-800"
          >
            <option value="">All Types</option>
            {allTypes.map((type) => (
              <option key={type} value={type}>
                {type}
              </option>
            ))}
          </select>
        </label>
      </div>

      <section className="overflow-hidden border-y border-gray-200 bg-white">
        <Table className="min-w-[980px]">
            <TableHeader>
              <TableRow className="hover:bg-white">
                <TableHead>Metric Name</TableHead>
                <TableHead>Metric Type</TableHead>
                <TableHead>Metric Level</TableHead>
                <TableHead>Tags</TableHead>
                <TableHead>Projects Used</TableHead>
                <TableHead>Owner</TableHead>
                <TableHead>Last Edit</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredMetrics.map((metric) => {
                const isSelected = metric.id === selectedMetric?.id;

                return (
                  <TableRow
                    key={metric.id}
                    data-state={isSelected ? "selected" : undefined}
                    className={cn(isSelected ? "bg-gray-50" : "")}
                  >
                    <TableCell className="min-w-[260px]">
                      <Link
                        href={`/dashboard/metrics/${encodeURIComponent(metric.id)}`}
                        className="block rounded-md focus:outline-none focus:ring-2 focus:ring-gray-300"
                      >
                        <p className="font-medium text-gray-900">{metric.name}</p>
                      </Link>
                    </TableCell>
                    <TableCell className="text-gray-900">
                      {metric.type}
                    </TableCell>
                    <TableCell className="text-gray-900">
                      {metric.level}
                    </TableCell>
                    <TableCell className="min-w-[280px]">
                      <div className="flex flex-wrap gap-1">
                        {metric.tags.length > 0 ? (
                          metric.tags.map((tag) => (
                            <span key={`${metric.id}-${tag}`} className="text-xs text-gray-700">
                              {tag}
                            </span>
                          ))
                        ) : (
                          <span className="text-sm text-gray-400">-</span>
                        )}
                      </div>
                    </TableCell>
                    <TableCell>{metric.projectCount ?? "-"}</TableCell>
                    <TableCell>{renderOwner(metric)}</TableCell>
                    <TableCell>{formatMetricDate(metric.updatedAt)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </section>
      </>
    );
}
