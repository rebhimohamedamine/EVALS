"use client";

import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Column,
  ColumnDef,
  SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowUp, ChevronDown, Search } from "lucide-react";

import { TagPills } from "@/components/metrics/TagPills";
import { formatMetricListDate } from "@/components/metrics/metrics-utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import { DashboardMetricItem } from "@/types/observability";

type MetricsWorkspaceProps = {
  metrics: DashboardMetricItem[];
  loadError: string | null;
  basePath?: string;
};

function SortableHeader({
  column,
  children,
}: {
  column: Column<DashboardMetricItem>;
  children: React.ReactNode;
}) {
  const direction = column.getIsSorted();

  return (
    <button
      type="button"
      className="inline-flex items-center gap-1 text-[13px] font-medium text-gray-500 transition-colors hover:text-gray-800"
      onClick={() => column.toggleSorting(direction === "asc")}
    >
      {children}
      {direction ? (
        <ArrowUp
          className={cn("h-3.5 w-3.5 text-[#534AB7]", direction === "desc" && "rotate-180")}
          aria-hidden="true"
        />
      ) : null}
    </button>
  );
}

function MultiSelectFilter({
  label,
  values,
  selected,
  onChange,
}: {
  label: string;
  values: string[];
  selected: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  return (
    <details className="relative">
      <summary className="flex h-10 min-w-[140px] cursor-pointer list-none items-center gap-2 rounded-xl border border-gray-200 bg-gray-50 px-3 text-sm font-medium text-gray-800">
        {label}
        {selected.size > 0 ? (
          <span className="rounded-full bg-[#534AB7]/10 px-1.5 text-xs font-medium text-[#534AB7]">
            {selected.size}
          </span>
        ) : null}
        <ChevronDown className="ml-auto h-3.5 w-3.5 text-gray-500" />
      </summary>
      <div className="absolute left-0 z-30 mt-2 max-h-64 min-w-52 overflow-auto rounded-lg border border-gray-200 bg-white p-2 shadow-xl">
        {values.length === 0 ? (
          <p className="px-2 py-1.5 text-sm text-gray-500">No options</p>
        ) : (
          values.map((value) => (
            <label
              key={value}
              className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-2 text-sm text-gray-700 hover:bg-gray-50"
            >
              <input
                type="checkbox"
                checked={selected.has(value)}
                onChange={() => {
                  const next = new Set(selected);
                  if (next.has(value)) next.delete(value);
                  else next.add(value);
                  onChange(next);
                }}
                className="accent-[#534AB7]"
              />
              {value}
            </label>
          ))
        )}
      </div>
    </details>
  );
}

function renderOwner(metric: DashboardMetricItem) {
  if (!metric.owner && !metric.ownerInitials) {
    return <span className="text-sm text-gray-400">—</span>;
  }

  return (
    <div className="flex items-center gap-2">
      <span className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-violet-100 text-[11px] font-semibold text-violet-700">
        {metric.ownerInitials ?? "?"}
      </span>
      <span className="text-sm text-gray-700">{metric.owner ?? "Unknown"}</span>
    </div>
  );
}

export function MetricsWorkspace({
  metrics,
  loadError,
  basePath = "/dashboard/metrics",
}: MetricsWorkspaceProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [sorting, setSorting] = useState<SortingState>([]);
  const [searchQuery, setSearchQuery] = useState(searchParams?.get("q") ?? "");

  const allLevels = useMemo(
    () => [...new Set(metrics.map((metric) => metric.level))].sort(),
    [metrics],
  );
  const allTypes = useMemo(
    () => [...new Set(metrics.map((metric) => metric.type))].sort(),
    [metrics],
  );
  const allTags = useMemo(
    () => [...new Set(metrics.flatMap((metric) => metric.tags))].sort(),
    [metrics],
  );

  const selectedLevels = useMemo(() => new Set(searchParams?.getAll("level") ?? []), [searchParams]);
  const selectedTypes = useMemo(() => new Set(searchParams?.getAll("type") ?? []), [searchParams]);
  const selectedTags = useMemo(() => new Set(searchParams?.getAll("tag") ?? []), [searchParams]);

  const filteredMetrics = useMemo(() => {
    const normalizedQuery = searchQuery.trim().toLowerCase();

    return metrics.filter((metric) => {
      if (selectedLevels.size > 0 && !selectedLevels.has(metric.level)) {
        return false;
      }
      if (selectedTypes.size > 0 && !selectedTypes.has(metric.type)) {
        return false;
      }
      if (selectedTags.size > 0 && !metric.tags.some((tag) => selectedTags.has(tag))) {
        return false;
      }
      if (!normalizedQuery) {
        return true;
      }

      const haystack = [
        metric.name,
        metric.id,
        metric.type,
        metric.level,
        ...metric.tags,
      ]
        .join(" ")
        .toLowerCase();

      return haystack.includes(normalizedQuery);
    });
  }, [metrics, searchQuery, selectedLevels, selectedTags, selectedTypes]);

  const updateMultiFilter = (key: string, values: Set<string>) => {
    const params = new URLSearchParams(searchParams?.toString() ?? "");
    params.delete(key);
    for (const value of values) {
      params.append(key, value);
    }
    if (searchQuery.trim()) {
      params.set("q", searchQuery.trim());
    } else {
      params.delete("q");
    }
    const query = params.toString();
    router.replace(query ? `${basePath}?${query}` : basePath);
  };

  const columns = useMemo<ColumnDef<DashboardMetricItem>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => <SortableHeader column={column}>Metric name</SortableHeader>,
        cell: ({ row }) => (
          <p className="font-medium text-gray-900">{row.original.name}</p>
        ),
      },
      {
        accessorKey: "type",
        header: ({ column }) => <SortableHeader column={column}>Metric type</SortableHeader>,
        cell: ({ row }) => <span className="text-gray-800">{row.original.type}</span>,
      },
      {
        accessorKey: "level",
        header: ({ column }) => <SortableHeader column={column}>Metric level</SortableHeader>,
        cell: ({ row }) => <span className="text-gray-800">{row.original.level}</span>,
      },
      {
        id: "tags",
        accessorFn: (row) => row.tags.join(", "),
        header: "Tags",
        enableSorting: false,
        cell: ({ row }) =>
          row.original.tags.length > 0 ? (
            <TagPills tags={row.original.tags} />
          ) : (
            <span className="text-sm text-gray-400">—</span>
          ),
      },
      {
        accessorKey: "projectCount",
        header: ({ column }) => <SortableHeader column={column}>Projects used</SortableHeader>,
        cell: ({ row }) =>
          row.original.projectCount === null ? (
            <span className="text-sm text-gray-400">—</span>
          ) : (
            <span className="text-gray-800">{row.original.projectCount}</span>
          ),
      },
      {
        id: "owner",
        accessorFn: (row) => row.owner ?? "",
        header: "Owner",
        enableSorting: false,
        cell: ({ row }) => renderOwner(row.original),
      },
      {
        accessorKey: "updatedAt",
        header: ({ column }) => <SortableHeader column={column}>Last edit</SortableHeader>,
        cell: ({ row }) => (
          <span className="text-gray-700">{formatMetricListDate(row.original.updatedAt)}</span>
        ),
        sortingFn: (left, right) => {
          const leftTime = Date.parse(left.original.updatedAt ?? "");
          const rightTime = Date.parse(right.original.updatedAt ?? "");
          return (Number.isNaN(leftTime) ? 0 : leftTime) - (Number.isNaN(rightTime) ? 0 : rightTime);
        },
      },
    ],
    [],
  );

  const table = useReactTable({
    data: filteredMetrics,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="space-y-6">
      <header className="border-b border-gray-200 pb-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div>
            <h1 className="text-base font-medium text-gray-900">Metrics</h1>
            <p className="mt-1 text-[13px] text-gray-500">
              Browse the metrics available in Qwery Eval and inspect their read-only definitions.
            </p>
          </div>
          <span className="inline-flex h-7 items-center rounded-full bg-gray-100 px-3 text-[13px] font-medium text-gray-600">
            {filteredMetrics.length} metric{filteredMetrics.length === 1 ? "" : "s"}
            {filteredMetrics.length !== metrics.length ? ` (${metrics.length} total)` : null}
          </span>
        </div>
      </header>

      {loadError ? (
        <section className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900 shadow-sm">
          <p className="font-medium">Backend metrics could not be loaded.</p>
          <p className="mt-1">{loadError}</p>
        </section>
      ) : null}

      {!loadError && metrics.length === 0 ? (
        <section className="border-y border-gray-200 py-8 text-sm text-gray-600">
          No metrics were returned by the backend.
        </section>
      ) : null}

      {metrics.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <div className="relative w-[240px]">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
              <Input
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search by name, type, level, or tag"
                className="h-10 rounded-xl border-gray-200 bg-gray-50 pl-9 text-sm"
              />
            </div>

            <label className="relative min-w-[140px]">
              <span className="sr-only">Filter by level</span>
              <select
                value={selectedLevels.size === 1 ? [...selectedLevels][0] : ""}
                onChange={(event) => {
                  const value = event.target.value;
                  updateMultiFilter("level", value ? new Set([value]) : new Set());
                }}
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

            <label className="relative min-w-[140px]">
              <span className="sr-only">Filter by type</span>
              <select
                value={selectedTypes.size === 1 ? [...selectedTypes][0] : ""}
                onChange={(event) => {
                  const value = event.target.value;
                  updateMultiFilter("type", value ? new Set([value]) : new Set());
                }}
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

            <MultiSelectFilter
              label="All Tags"
              values={allTags}
              selected={selectedTags}
              onChange={(next) => updateMultiFilter("tag", next)}
            />

            {(selectedLevels.size > 0 || selectedTypes.size > 0 || selectedTags.size > 0 || searchQuery) ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-10 border-gray-200 text-gray-700"
                onClick={() => {
                  setSearchQuery("");
                  router.replace(basePath);
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>

          <section className="overflow-hidden rounded-xl border border-gray-200 bg-white">
            <Table className="min-w-[980px]">
              <TableHeader>
                {table.getHeaderGroups().map((headerGroup) => (
                  <TableRow key={headerGroup.id} className="hover:bg-white">
                    {headerGroup.headers.map((header) => (
                      <TableHead
                        key={header.id}
                        className="h-11 px-4 text-[13px] font-medium normal-case tracking-normal text-gray-500"
                      >
                        {header.isPlaceholder
                          ? null
                          : flexRender(header.column.columnDef.header, header.getContext())}
                      </TableHead>
                    ))}
                  </TableRow>
                ))}
              </TableHeader>
              <TableBody>
                {table.getRowModel().rows.length === 0 ? (
                  <TableRow className="hover:bg-white">
                    <TableCell colSpan={columns.length} className="h-24 text-center text-sm text-gray-500">
                      No metrics match the current filters.
                    </TableCell>
                  </TableRow>
                ) : (
                  table.getRowModel().rows.map((row) => (
                    <TableRow
                      key={row.id}
                      className="cursor-pointer hover:bg-gray-50/80"
                      onClick={() => {
                        router.push(`${basePath}/${encodeURIComponent(row.original.id)}`);
                      }}
                    >
                      {row.getVisibleCells().map((cell) => (
                        <TableCell key={cell.id} className="px-4 py-3">
                          {flexRender(cell.column.columnDef.cell, cell.getContext())}
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </section>
        </>
      ) : null}
    </div>
  );
}
