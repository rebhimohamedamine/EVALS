"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ColumnDef,
  SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowUpDown } from "lucide-react";

import { ProjectRow } from "@/components/ProjectRow";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Project } from "@/types/project";

type ProjectsTableProps = {
  projects: Project[];
  loading?: boolean;
};

export function ProjectsTable({ projects, loading = false }: ProjectsTableProps) {
  const router = useRouter();
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<Project>[]>(
    () => [
      {
        accessorKey: "name",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Project Name
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <div className="flex items-center gap-2 font-medium text-gray-900">
            <span>{row.original.name}</span>
            {row.original.isSample ? <Badge variant="sample">Sample</Badge> : null}
          </div>
        ),
      },
      {
        accessorKey: "logStreams",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Log Streams
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-medium tabular-nums text-gray-700">
            {row.getValue("logStreams") as number}
          </span>
        ),
      },
      {
        accessorKey: "experiments",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Experiments
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-medium tabular-nums text-gray-700">
            {row.getValue("experiments") as number}
          </span>
        ),
      },
      {
        accessorKey: "lastModified",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Last Modified
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => <span className="text-gray-600">{row.getValue("lastModified") as string}</span>,
      },
      {
        accessorKey: "created",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Created
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => <span className="text-gray-600">{row.getValue("created") as string}</span>,
      },
      {
        accessorKey: "owner",
        header: ({ column }) => (
          <Button
            variant="ghost"
            className="h-auto px-0 text-xs font-medium uppercase tracking-wide text-gray-500 hover:bg-transparent"
            onClick={() => column.toggleSorting(column.getIsSorted() === "asc")}
          >
            Owner
            <ArrowUpDown className="ml-1 h-3.5 w-3.5" />
          </Button>
        ),
        cell: ({ row }) => (
          <span className="font-medium text-gray-800">{row.getValue("owner") as string}</span>
        ),
      },
    ],
    [],
  );

  const table = useReactTable({
    data: projects,
    columns,
    state: {
      sorting,
    },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center justify-between border-b border-gray-200 px-4 py-3 sm:px-6">
        <h2 className="text-sm font-semibold uppercase tracking-wide text-gray-500">Projects</h2>
        <p className="text-sm text-gray-500">
          {loading ? (
            <span className="font-semibold text-gray-800">Loading...</span>
          ) : (
            <>
              <span className="font-semibold text-gray-800">{projects.length}</span> results
            </>
          )}
        </p>
      </div>

      <Table>
        <TableHeader>
          {table.getHeaderGroups().map((headerGroup) => (
            <TableRow key={headerGroup.id} className="hover:bg-white">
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
          {loading ? (
            <TableRow>
              <TableCell className="h-28 text-center text-gray-500" colSpan={columns.length}>
                Loading projects from backend...
              </TableCell>
            </TableRow>
          ) : table.getRowModel().rows.length ? (
            table
              .getRowModel()
              .rows.map((row) => (
                <ProjectRow
                  key={row.id}
                  row={row}
                  onClick={() => router.push(`/dashboard/projects/${row.original.id}`)}
                />
              ))
          ) : (
            <TableRow>
              <TableCell className="h-28 text-center text-gray-500" colSpan={columns.length}>
                No projects found.
              </TableCell>
            </TableRow>
          )}
        </TableBody>
      </Table>
    </div>
  );
}