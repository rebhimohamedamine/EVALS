"use client";

import { useRouter } from "next/navigation";

import { useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export type DatasetSectionRow = {
  id: string;
  name: string;
  project: string;
  description: string;
  updatedAt: string;
  href: string;
  meta?: string | null;
};

type DatasetSectionTableProps = {
  title: string;
  description: string;
  rows: DatasetSectionRow[];
  emptyMessage: string;
};

function formatTimestamp(value: string) {
  const parsed = Date.parse(value);
  if (Number.isNaN(parsed)) {
    return value || "-";
  }

  return new Date(parsed).toLocaleString();
}

export function DatasetSectionTable({
  title,
  description,
  rows,
  emptyMessage,
}: DatasetSectionTableProps) {
  const router = useRouter();
  const { beginNavigation } = useDashboardNavigationFeedback();

  return (
    <section className="rounded-xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-200 px-5 py-4">
        <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
        <p className="mt-1 text-sm text-gray-600">{description}</p>
      </div>

      <Table>
        <TableHeader>
          <TableRow className="hover:bg-white">
            <TableHead>Name</TableHead>
            <TableHead>Project</TableHead>
            <TableHead>Description</TableHead>
            <TableHead>Updated</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length > 0 ? (
            rows.map((row) => (
              <TableRow
                key={row.id}
                className="cursor-pointer"
                onClick={() => {
                  beginNavigation(row.href);
                  router.push(row.href);
                }}
              >
                <TableCell className="font-medium text-gray-900">
                  <span>{row.name}</span>
                  {row.meta ? <span className="mt-1 block text-xs font-normal text-gray-500">{row.meta}</span> : null}
                </TableCell>
                <TableCell className="text-gray-700">{row.project}</TableCell>
                <TableCell className="max-w-[520px] text-gray-700">{row.description || "No description"}</TableCell>
                <TableCell className="whitespace-nowrap text-gray-600">{formatTimestamp(row.updatedAt)}</TableCell>
              </TableRow>
            ))
          ) : (
            <TableRow>
              <TableCell colSpan={4} className="h-24 text-center text-sm text-gray-500">
                {emptyMessage}
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </section>
  );
}
