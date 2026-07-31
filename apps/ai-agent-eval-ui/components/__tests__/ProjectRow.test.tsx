import { useMemo } from "react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { describe, expect, it, vi } from "vitest";
import { ProjectRow } from "../ProjectRow";
import { Project } from "@/types/project";

const project: Project = {
  id: "proj-1",
  name: "Alpha Project",
  isSample: false,
  logStreams: 4,
  experiments: 2,
  lastModified: "2 hours ago",
  created: "3 days ago",
  owner: "Ada Lovelace",
};

function TestTable({ onClick }: { onClick: () => void }) {
  const columns = useMemo<ColumnDef<Project>[]>(
    () => [
      { accessorKey: "name", header: "Name", cell: ({ row }) => row.original.name },
      { accessorKey: "owner", header: "Owner", cell: ({ row }) => row.original.owner },
    ],
    [],
  );

  const table = useReactTable({
    data: [project],
    columns,
    getCoreRowModel: getCoreRowModel(),
  });

  const row = table.getRowModel().rows[0];

  return (
    <table>
      <tbody>
        <ProjectRow row={row} onClick={onClick} />
      </tbody>
    </table>
  );
}

describe("ProjectRow", () => {
  it("renders the visible cells for the row via flexRender", () => {
    render(<TestTable onClick={vi.fn()} />);

    expect(screen.getByText("Alpha Project")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
  });

  it("calls onClick when the row is clicked", async () => {
    const onClick = vi.fn();
    render(<TestTable onClick={onClick} />);

    await userEvent.click(screen.getByText("Alpha Project"));

    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
