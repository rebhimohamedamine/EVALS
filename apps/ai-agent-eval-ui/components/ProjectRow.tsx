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
    <TableRow className="cursor-pointer" onClick={onClick}>
      {row.getVisibleCells().map((cell) => (
        <TableCell key={cell.id}>
          {flexRender(cell.column.columnDef.cell, cell.getContext())}
        </TableCell>
      ))}
    </TableRow>
  );
}