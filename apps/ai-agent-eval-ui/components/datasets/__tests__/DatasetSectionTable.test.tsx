import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DatasetSectionTable,
  type DatasetSectionRow,
} from "../DatasetSectionTable";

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

function makeRow(overrides: Partial<DatasetSectionRow> & { id: string }): DatasetSectionRow {
  return {
    id: overrides.id,
    name: overrides.name ?? `Dataset ${overrides.id}`,
    project: overrides.project ?? "Project Alpha",
    description: overrides.description ?? "A sample dataset",
    updatedAt: overrides.updatedAt ?? "2024-05-01T12:00:00.000Z",
    href: overrides.href ?? `/dashboard/datasets/${overrides.id}`,
    meta: overrides.meta,
  };
}

describe("DatasetSectionTable", () => {
  it("renders the title, description, and row data", () => {
    const row = makeRow({ id: "ds-1", meta: "single-turn" });
    render(
      <DatasetSectionTable
        title="Single-turn datasets"
        description="Datasets used for one-shot evaluation."
        rows={[row]}
        emptyMessage="No datasets found."
      />,
    );

    expect(
      screen.getByRole("heading", { name: "Single-turn datasets" }),
    ).toBeInTheDocument();
    expect(
      screen.getByText("Datasets used for one-shot evaluation."),
    ).toBeInTheDocument();
    expect(screen.getByText(row.name)).toBeInTheDocument();
    expect(screen.getByText(row.project)).toBeInTheDocument();
    expect(screen.getByText(row.description)).toBeInTheDocument();
    expect(screen.getByText("single-turn")).toBeInTheDocument();

    const expectedUpdatedAt = new Date(
      Date.parse(row.updatedAt),
    ).toLocaleString();
    expect(screen.getByText(expectedUpdatedAt)).toBeInTheDocument();
  });

  it("falls back to 'No description' when description is empty", () => {
    const row = makeRow({ id: "ds-2", description: "" });
    render(
      <DatasetSectionTable
        title="Datasets"
        description="desc"
        rows={[row]}
        emptyMessage="No datasets found."
      />,
    );

    expect(screen.getByText("No description")).toBeInTheDocument();
  });

  it("renders the empty message when there are no rows", () => {
    render(
      <DatasetSectionTable
        title="Datasets"
        description="desc"
        rows={[]}
        emptyMessage="No datasets have been created yet."
      />,
    );

    expect(
      screen.getByText("No datasets have been created yet."),
    ).toBeInTheDocument();
  });

  it("navigates to the row href when a row is clicked", async () => {
    const row = makeRow({ id: "ds-3", href: "/dashboard/datasets/ds-3" });
    render(
      <DatasetSectionTable
        title="Datasets"
        description="desc"
        rows={[row]}
        emptyMessage="No datasets found."
      />,
    );

    const dataRow = screen.getAllByRole("row")[1]!;
    await userEvent.click(within(dataRow).getByText(row.name));

    expect(beginNavigationMock).toHaveBeenCalledWith("/dashboard/datasets/ds-3");
    expect(pushMock).toHaveBeenCalledWith("/dashboard/datasets/ds-3");
  });
});
