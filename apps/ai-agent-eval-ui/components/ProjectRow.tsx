"use client";

import { flexRender, Row } from "@tanstack/react-table";

import { TableCell, TableRow } from "@/components/ui/table";
import { Project } from "@/types/project";

type ProjectRowProps = {
  row: Row<Project>;
  onClick: () => void;
};

export function ProjectRow({ row, onClick }: ProjectRowProps) {
  return (
    <TableRow className="h-11 cursor-pointer border-gray-200/70 hover:bg-gray-50/80" onClick={onClick}>
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id} className="px-4 py-0 text-[13px]">
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </TableCell>
      ))}
    </TableRow>
  );
}
