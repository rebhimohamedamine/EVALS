"use client";

import { useRouter } from "next/navigation";
import {
  ColumnDef,
  flexRender,
  getCoreRowModel,
  useReactTable,
} from "@tanstack/react-table";

import { Button } from "@/components/ui/button";
import { useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
import { SectionCard } from "@/components/ui/SectionCard";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { ObservabilityStream } from "@/types/observability";

const columns: ColumnDef<ObservabilityStream>[] = [
  {
    accessorKey: "name",
    header: "Name",
    cell: ({ row }) => <span className="font-medium text-gray-900">{row.original.name}</span>,
  },
  {
    accessorKey: "source",
    header: "Source",
  },
  {
    accessorKey: "lastActivity",
    header: "Last activity",
  },
  {
    accessorKey: "traceCount",
    header: "Trace count",
    cell: ({ row }) => row.original.traceCount.toLocaleString(),
  },
];

type ObservabilityTableProps = {
  rows: ObservabilityStream[];
  projectId?: string;
  loading?: boolean;
};

export function ObservabilityTable({ rows, projectId, loading = false }: ObservabilityTableProps) {
  const router = useRouter();
  const { beginNavigation } = useDashboardNavigationFeedback();

  const table = useReactTable({
    data: rows,
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <SectionCard
      title="Observability"
      description="Track all observed agent traces flowing through your system."
      action={<Button size="sm">Create stream</Button>}
      loading={loading}
      bodyClassName="space-y-4"
    >
      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id}>
              {headerGroup.headers.map((header) => (
                <TableHead key={header.id}>
                  {header.isPlaceholder
                    ? null
                    : flexRender(header.column.columnDef.header, header.getContext())}
                </TableHead>
              ))}
            </TableRow>
          ))}
        </TableHeader>
        <TableBody>
          {table.getRowModel().rows.map((row) => (
            <TableRow
              key={row.id}
              className={projectId ? "cursor-pointer" : undefined}
              onClick={() => {
                if (!projectId) {
                  return;
                }

                const href = `/dashboard/projects/${projectId}/observability/${row.original.id}`;
                beginNavigation(href);
                router.push(href);
              }}
            >
              {row.getVisibleCells().map((cell) => (
                <TableCell key={cell.id}>
                  {flexRender(cell.column.columnDef.cell, cell.getContext())}
                </TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <div>
        <Button variant="outline" size="sm">
          View traces
        </Button>
      </div>
    </SectionCard>
  );
}
