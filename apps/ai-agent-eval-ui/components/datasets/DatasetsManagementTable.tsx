"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { Badge } from "@/components/ui/badge";
import { useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { cn } from "@/lib/utils";

export type DatasetManagerRow = {
  id: string;
  name: string;
  projectCount: number;
  rowCount: number;
  status?: "imported" | "not-imported";
  createdBy: {
    name: string;
    email: string;
  };
  createdAt: string;
  updatedAt: string;
  href: string;
};

type DatasetsManagementTableProps = {
  rows: DatasetManagerRow[];
  emptyMessage: string;
};

type SortDirection = "asc" | "desc";

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

function SortArrow({ active, direction }: { active: boolean; direction: SortDirection }) {
  return (
    <span className="inline-flex flex-col leading-none">
      <svg
        viewBox="0 0 10 10"
        className={cn("h-2.5 w-2.5", active && direction === "asc" ? "text-gray-900" : "text-gray-300")}
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M5 2L8 6H2L5 2Z" />
      </svg>
      <svg
        viewBox="0 0 10 10"
        className={cn("-mt-0.5 h-2.5 w-2.5", active && direction === "desc" ? "text-gray-900" : "text-gray-300")}
        fill="currentColor"
        aria-hidden="true"
      >
        <path d="M5 8L2 4H8L5 8Z" />
      </svg>
    </span>
  );
}

export function DatasetsManagementTable({
  rows,
  emptyMessage,
}: DatasetsManagementTableProps) {
  const router = useRouter();
  const { beginNavigation } = useDashboardNavigationFeedback();
  const [sortDirection, setSortDirection] = useState<SortDirection>("desc");
  const hasStatus = rows.some((row) => row.status);

  const orderedRows = useMemo(() => {
    return [...rows].sort((left, right) => {
      const leftTime = Date.parse(left.createdAt);
      const rightTime = Date.parse(right.createdAt);
      const fallback = left.name.localeCompare(right.name);

      if (Number.isNaN(leftTime) || Number.isNaN(rightTime)) {
        return sortDirection === "asc" ? fallback : -fallback;
      }

      return sortDirection === "asc" ? leftTime - rightTime : rightTime - leftTime;
    });
  }, [rows, sortDirection]);

  return (
    <section className="overflow-hidden rounded-md border border-gray-200 bg-white">
      <div className="overflow-x-auto">
        <table className="min-w-[1080px] w-full border-separate border-spacing-0 text-sm">
          <thead className="bg-[#fbfbfd]">
            <tr>
              <th className="border-b border-gray-200 px-5 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                Dataset Name
              </th>
              {hasStatus ? (
                <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                  Status
                </th>
              ) : null}
              <th className="border-b border-gray-200 px-4 py-4 text-center text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                Projects
              </th>
              <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                Rows
              </th>
              <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                Created by
              </th>
              <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                <button
                  type="button"
                  onClick={() => setSortDirection((current) => (current === "desc" ? "asc" : "desc"))}
                  className="inline-flex items-center gap-2 text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500 transition hover:text-gray-900"
                >
                  <span>Created at</span>
                  <SortArrow active direction={sortDirection} />
                </button>
              </th>
              <th className="border-b border-gray-200 px-4 py-4 text-left text-[11px] font-semibold uppercase tracking-[0.18em] text-gray-500">
                Last updated at
              </th>
            </tr>
          </thead>
          <tbody>
            {orderedRows.length > 0 ? (
              orderedRows.map((row) => {
                const creatorInitial = row.createdBy.name.charAt(0).toUpperCase() || "W";
                const statusLabel = row.status === "imported" ? "Imported" : "Not imported";
                const statusClassName =
                  row.status === "imported"
                    ? "rounded-full bg-emerald-100 text-emerald-700"
                    : "rounded-full bg-slate-100 text-slate-700";

                return (
                  <tr
                    key={row.id}
                    onClick={() => {
                      beginNavigation(row.href);
                      router.push(row.href);
                    }}
                    className="cursor-pointer transition-colors hover:bg-[#fafafe]"
                  >
                    <td className="border-b border-gray-100 px-5 py-4">
                      <div className="max-w-[290px]">
                        <p className="truncate font-medium text-gray-900" title={row.name}>
                          {row.name}
                        </p>
                      </div>
                    </td>
                    {hasStatus ? (
                      <td className="border-b border-gray-100 px-4 py-4">
                        {row.status ? (
                          <Badge className={statusClassName}>{statusLabel}</Badge>
                        ) : (
                          <span className="text-sm text-gray-500">-</span>
                        )}
                      </td>
                    ) : null}
                    <td className="border-b border-gray-100 px-4 py-4 text-center">
                      <span className="inline-flex min-w-[36px] items-center justify-center rounded-full bg-gray-100 px-3 py-1 text-xs font-semibold text-gray-700">
                        {row.projectCount}
                      </span>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 text-gray-800">
                      {row.rowCount.toLocaleString()}
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4">
                      <div className="flex min-w-0 items-center gap-3">
                        <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-violet-100 text-sm font-semibold text-violet-700">
                          {creatorInitial}
                        </span>
                        <div className="min-w-0">
                          <p className="truncate font-medium text-gray-900" title={row.createdBy.name}>
                            {row.createdBy.name}
                          </p>
                          <p className="truncate text-xs text-gray-500" title={row.createdBy.email}>
                            {row.createdBy.email}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-600">
                      {formatTimestamp(row.createdAt)}
                    </td>
                    <td className="border-b border-gray-100 px-4 py-4 whitespace-nowrap text-gray-600">
                      {formatTimestamp(row.updatedAt)}
                    </td>
                  </tr>
                );
              })
            ) : (
              <tr>
                <td colSpan={hasStatus ? 7 : 6} className="px-5 py-12 text-center text-sm text-gray-500">
                  {emptyMessage}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
