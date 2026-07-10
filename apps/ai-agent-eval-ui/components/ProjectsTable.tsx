"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  Column,
  ColumnDef,
  SortingState,
  flexRender,
  getCoreRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table";
import { ArrowUp, Folder, Star } from "lucide-react";

import { ProjectRow } from "@/components/ProjectRow";
import { useDashboardNavigationFeedback } from "@/components/progress/DashboardNavigationFeedback";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";
import { Project } from "@/types/project";

type ProjectsTableProps = {
  projects: Project[];
  loading?: boolean;
  activeTab: "all" | "bookmarked";
  onTabChange: (value: "all" | "bookmarked") => void;
  onToggleBookmark: (project: Project) => void;
  bookmarkingProjectIds?: Set<string>;
};

function SortableHeader({
  column,
  children,
  align = "left",
}: {
  column: Column<Project>;
  children: React.ReactNode;
  align?: "left" | "right";
}) {
  const direction = column.getIsSorted();

  return (
    <Button
      variant="ghost"
      className={cn(
        "h-auto gap-1 px-0 text-[11px] font-medium uppercase tracking-[0.08em] text-gray-950/40 hover:bg-transparent hover:text-gray-600",
        align === "right" && "ml-auto",
      )}
      onClick={() => column.toggleSorting(direction === "asc")}
    >
      {children}
      <ArrowUp
        className={cn(
          "h-3 w-3 text-gray-400 transition-transform",
          direction === "desc" && "rotate-180",
          !direction && "opacity-45",
        )}
      />
    </Button>
  );
}

function looksLikeIdentifier(value: string) {
  return (
    /^[0-9a-f]{8}-[0-9a-f-]{27,}$/i.test(value) ||
    (/^[a-z0-9_-]{20,}$/i.test(value) && !value.includes(" "))
  );
}

export function ProjectsTable({
  projects,
  loading = false,
  activeTab,
  onTabChange,
  onToggleBookmark,
  bookmarkingProjectIds = new Set(),
}: ProjectsTableProps) {
  const router = useRouter();
  const { beginNavigation } = useDashboardNavigationFeedback();
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<Project>[]>(
    () => [
      {
        id: "bookmark",
        header: "",
        enableSorting: false,
        cell: ({ row }) => {
          const project = row.original;
          const disabled = bookmarkingProjectIds.has(project.id);
          const bookmarked = project.bookmarked ?? false;

          return (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-7 w-7 text-gray-400 hover:bg-gray-100 hover:text-[#534AB7]"
              disabled={disabled}
              aria-label={bookmarked ? "Remove bookmark" : "Bookmark project"}
              title={bookmarked ? "Remove bookmark" : "Bookmark project"}
              onClick={(event) => {
                event.stopPropagation();
                onToggleBookmark(project);
              }}
            >
              <Star
                className={cn(
                  "h-4 w-4",
                  bookmarked && "fill-[#534AB7] text-[#534AB7]",
                  disabled && "opacity-50",
                )}
              />
            </Button>
          );
        },
      },
      {
        accessorKey: "name",
        header: ({ column }) => <SortableHeader column={column}>Project name</SortableHeader>,
        cell: ({ row }) => {
          const identifier = looksLikeIdentifier(row.original.name);

          return (
            <div className="flex min-w-0 items-center gap-2 font-medium text-gray-900">
              <Folder className="h-3.5 w-3.5 shrink-0 text-gray-400" />
              <span
                className={cn(
                  "min-w-0 truncate",
                  identifier &&
                    "max-w-[240px] rounded-md bg-gray-100 px-2 py-0.5 font-mono text-[11px] font-normal text-gray-600",
                )}
                title={row.original.name}
              >
                {row.original.name}
              </span>
              {row.original.isSample ? <Badge variant="sample">Sample</Badge> : null}
            </div>
          );
        },
      },
      {
        accessorKey: "logStreams",
        header: ({ column }) => (
          <SortableHeader column={column} align="right">
            Log streams
          </SortableHeader>
        ),
        cell: ({ row }) => (
          <span className="block text-right tabular-nums text-[#6B7280]">
            {row.getValue("logStreams") as number}
          </span>
        ),
      },
      {
        accessorKey: "experiments",
        header: ({ column }) => (
          <SortableHeader column={column} align="right">
            Experiments
          </SortableHeader>
        ),
        cell: ({ row }) => {
          const count = row.getValue("experiments") as number;
          return (
            <span className="block text-right tabular-nums text-[#6B7280]">
              {count === 0 ? "—" : count}
            </span>
          );
        },
      },
      {
        accessorKey: "lastModified",
        header: ({ column }) => <SortableHeader column={column}>Last modified</SortableHeader>,
        cell: ({ row }) => (
          <span className="text-xs text-gray-400">{row.getValue("lastModified") as string}</span>
        ),
      },
      {
        accessorKey: "created",
        header: ({ column }) => <SortableHeader column={column}>Created</SortableHeader>,
        cell: ({ row }) => (
          <span className="text-xs text-gray-400">{row.getValue("created") as string}</span>
        ),
      },
      {
        accessorKey: "owner",
        header: ({ column }) => <SortableHeader column={column}>Owner</SortableHeader>,
        cell: ({ row }) => (
          <span className="text-[13px] text-gray-600">{row.getValue("owner") as string}</span>
        ),
      },
    ],
    [bookmarkingProjectIds, onToggleBookmark],
  );

  const table = useReactTable({
    data: projects,
    columns,
    state: { sorting },
    onSortingChange: setSorting,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  return (
    <div>
      <div className="mb-3 flex items-end justify-between gap-4">
        <Tabs
          value={activeTab}
          onValueChange={(value) => onTabChange(value as "all" | "bookmarked")}
        >
          <TabsList>
            <TabsTrigger value="all">All projects</TabsTrigger>
            <TabsTrigger value="bookmarked">Bookmarked</TabsTrigger>
          </TabsList>
        </Tabs>

        <p className="pb-2 text-[13px] text-gray-500">
          {loading ? "—" : `${projects.length} ${projects.length === 1 ? "result" : "results"}`}
        </p>
      </div>

      <div className="overflow-hidden rounded-lg border border-gray-200/80 bg-white">
        <Table>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id} className="h-10 hover:bg-white">
                {headerGroup.headers.map((header, index) => (
                  <TableHead
                    key={header.id}
                    className={cn("h-10 px-4", (index === 2 || index === 3) && "text-right")}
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
            {loading ? (
              Array.from({ length: 8 }, (_, rowIndex) => (
                <TableRow
                  key={`project-skeleton-${rowIndex}`}
                  className="h-11 border-gray-200"
                  aria-busy="true"
                >
                  {columns.map((_, cellIndex) => (
                    <TableCell key={cellIndex} className="h-11 px-4 py-0">
                      <div
                        className={cn(
                          "h-3 animate-pulse rounded bg-gray-300",
                          cellIndex === 1
                            ? "w-44"
                            : cellIndex === 2 || cellIndex === 3
                              ? "ml-auto w-10"
                              : "w-24",
                        )}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              ))
            ) : table.getRowModel().rows.length ? (
              table.getRowModel().rows.map((row) => (
                <ProjectRow
                  key={row.id}
                  row={row}
                  onClick={() => {
                    const href = `/dashboard/projects/${row.original.id}`;
                    window.localStorage.setItem(
                      "evals-active-project-id",
                      row.original.id,
                    );
                    beginNavigation(href);
                    router.push(href);
                  }}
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
    </div>
  );
}
