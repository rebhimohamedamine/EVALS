import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { DatasetsOverview } from "../DatasetsOverview";
import type { DatasetManagerRow } from "../DatasetsManagementTable";

const { replaceMock, refreshMock } = vi.hoisted(() => ({
  replaceMock: vi.fn(),
  refreshMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: replaceMock, refresh: refreshMock }),
}));

vi.mock("@/components/progress/DashboardNavigationFeedback", () => ({
  useDashboardNavigationFeedback: () => ({
    beginNavigation: vi.fn(),
    pendingPathname: null,
  }),
}));

function makeRow(overrides: Partial<DatasetManagerRow> & { id: string }): DatasetManagerRow {
  return {
    id: overrides.id,
    name: overrides.name ?? `Dataset ${overrides.id}`,
    projectCount: overrides.projectCount ?? 1,
    rowCount: overrides.rowCount ?? 10,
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

describe("DatasetsOverview", () => {
  const singleTurnRows = [makeRow({ id: "single-1", name: "Single turn dataset" })];
  const multiTurnRows = [makeRow({ id: "multi-1", name: "Multi turn dataset" })];
  const benchmarkRows = [makeRow({ id: "bench-1", name: "Benchmark dataset" })];

  it("renders single-turn rows by default", () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    expect(screen.getByText("Single turn dataset")).toBeInTheDocument();
    expect(screen.queryByText("Multi turn dataset")).not.toBeInTheDocument();
    expect(screen.queryByText("Benchmark dataset")).not.toBeInTheDocument();
  });

  it("falls back to single-turn when initialKind is unrecognized", () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="not-a-real-kind"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    expect(screen.getByText("Single turn dataset")).toBeInTheDocument();
  });

  it("switches to the benchmark tab, shows its rows, and updates the route", async () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Benchmark" }));

    expect(screen.getByText("Benchmark dataset")).toBeInTheDocument();
    expect(screen.queryByText("Single turn dataset")).not.toBeInTheDocument();
    expect(replaceMock).toHaveBeenCalledWith("/dashboard/datasets?kind=benchmark");
  });

  it("shows the multi-turn empty message when switching tabs with no rows", async () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={[]}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    await userEvent.click(screen.getByRole("tab", { name: "Multi turn" }));

    expect(screen.getByText("No multi-turn datasets found.")).toBeInTheDocument();
  });

  it("renders the load error banner when loadError is provided", () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError="Backend unavailable"
      />,
    );

    expect(screen.getByText("Datasets could not be loaded.")).toBeInTheDocument();
    expect(screen.getByText("Backend unavailable")).toBeInTheDocument();
  });

  it("does not render the load error banner when loadError is null", () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    expect(screen.queryByText("Datasets could not be loaded.")).not.toBeInTheDocument();
  });

  it("opens the create dataset modal for single-turn datasets", async () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="single-turn"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    await userEvent.click(screen.getByTestId("create-dataset-open"));
    expect(screen.getByTestId("create-dataset-modal")).toBeInTheDocument();
  });

  it("shows create button on benchmark tab too", () => {
    render(
      <DatasetsOverview
        projectId="proj-1"
        initialKind="benchmark"
        singleTurnRows={singleTurnRows}
        multiTurnRows={multiTurnRows}
        benchmarkRows={benchmarkRows}
        loadError={null}
      />,
    );

    expect(screen.getByTestId("create-dataset-open")).toBeInTheDocument();
  });
});
