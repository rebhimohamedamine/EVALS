import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DatasetsManagementTable,
  type DatasetManagerRow,
} from "../DatasetsManagementTable";

const { pushMock, beginNavigationMock } = vi.hoisted(() => ({
  pushMock: vi.fn(),
  beginNavigationMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: pushMock, replace: vi.fn() }),
}));

vi.mock("@/components/progress/DashboardNavigationFeedback", () => ({
  useDashboardNavigationFeedback: () => ({
    beginNavigation: beginNavigationMock,
    pendingPathname: null,
  }),
}));

function makeRow(overrides: Partial<DatasetManagerRow> & { id: string }): DatasetManagerRow {
  return {
    id: overrides.id,
    name: overrides.name ?? `Dataset ${overrides.id}`,
    projectCount: overrides.projectCount ?? 2,
    rowCount: overrides.rowCount ?? 120,
    status: overrides.status,
    createdBy: overrides.createdBy ?? {
      name: "Ada Lovelace",
      email: "ada@example.com",
    },
    createdAt: overrides.createdAt ?? "2024-01-01T00:00:00.000Z",
    updatedAt: overrides.updatedAt ?? "2024-01-02T00:00:00.000Z",
    href: overrides.href ?? `/dashboard/datasets/${overrides.id}`,
  };
}

describe("DatasetsManagementTable", () => {
  it("renders row details without a Status column when no row has status", () => {
    const row = makeRow({ id: "ds-1" });
    render(<DatasetsManagementTable rows={[row]} emptyMessage="No datasets" />);

    expect(screen.queryByText("Status")).not.toBeInTheDocument();
    expect(screen.getByText(row.name)).toBeInTheDocument();
    expect(screen.getByText("120")).toBeInTheDocument();
    expect(screen.getByText("Ada Lovelace")).toBeInTheDocument();
    expect(screen.getByText("ada@example.com")).toBeInTheDocument();
    expect(screen.getByText("A")).toBeInTheDocument();
  });

  it("renders a Status column and badges when at least one row has status", () => {
    const imported = makeRow({ id: "ds-imported", status: "imported" });
    const notImported = makeRow({ id: "ds-plain", status: "not-imported" });
    render(
      <DatasetsManagementTable
        rows={[imported, notImported]}
        emptyMessage="No datasets"
      />,
    );

    expect(screen.getByText("Status")).toBeInTheDocument();
    expect(screen.getByText("Imported")).toBeInTheDocument();
    expect(screen.getByText("Not imported")).toBeInTheDocument();
  });

  it("shows a fallback initial of 'W' when the creator name is empty", () => {
    const row = makeRow({
      id: "ds-anon",
      createdBy: { name: "", email: "anon@example.com" },
    });
    render(<DatasetsManagementTable rows={[row]} emptyMessage="No datasets" />);

    expect(screen.getByText("W")).toBeInTheDocument();
  });

  it("renders the empty message when there are no rows", () => {
    render(<DatasetsManagementTable rows={[]} emptyMessage="Nothing to show." />);

    expect(screen.getByText("Nothing to show.")).toBeInTheDocument();
  });

  it("defaults to sorting by created date descending, and toggles on header click", async () => {
    const older = makeRow({
      id: "older",
      name: "Older dataset",
      createdAt: "2023-01-01T00:00:00.000Z",
    });
    const newer = makeRow({
      id: "newer",
      name: "Newer dataset",
      createdAt: "2024-06-01T00:00:00.000Z",
    });
    render(
      <DatasetsManagementTable rows={[older, newer]} emptyMessage="No datasets" />,
    );

    const dataRows = () => screen.getAllByRole("row").slice(1);
    expect(within(dataRows()[0]!).getByText("Newer dataset")).toBeInTheDocument();
    expect(within(dataRows()[1]!).getByText("Older dataset")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: /Created at/i }));

    expect(within(dataRows()[0]!).getByText("Older dataset")).toBeInTheDocument();
    expect(within(dataRows()[1]!).getByText("Newer dataset")).toBeInTheDocument();
  });

  it("navigates to the row href when a row is clicked", async () => {
    const row = makeRow({ id: "ds-nav", href: "/dashboard/datasets/ds-nav" });
    render(<DatasetsManagementTable rows={[row]} emptyMessage="No datasets" />);

    const dataRow = screen.getAllByRole("row")[1]!;
    await userEvent.click(within(dataRow).getByText(row.name));

    expect(beginNavigationMock).toHaveBeenCalledWith("/dashboard/datasets/ds-nav");
    expect(pushMock).toHaveBeenCalledWith("/dashboard/datasets/ds-nav");
  });
});
