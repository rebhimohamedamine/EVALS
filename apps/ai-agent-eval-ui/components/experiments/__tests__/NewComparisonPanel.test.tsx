import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NewComparisonPanel } from "../NewComparisonPanel";
import type {
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
  RepositoryExperimentSummary,
} from "@/types/repository-experiments";

function makeExperiment(
  overrides: Partial<RepositoryExperimentSummary> = {},
): RepositoryExperimentSummary {
  return {
    id: "exp-1",
    name: "Core experiment",
    datasetName: "Core dataset",
    baselineVariantId: "baseline",
    primaryMetric: { name: "executionAccuracy", direction: "higher_is_better" },
    filePath: "experiments/core.json",
    ...overrides,
  };
}

function makeRun(overrides: Partial<RepositoryExperimentRun> = {}): RepositoryExperimentRun {
  return {
    id: "run-1",
    repositoryId: "repo-1",
    experimentId: "exp-1",
    datasetId: "dataset-1",
    datasetName: "Core dataset",
    status: "completed",
    primaryMetric: { name: "executionAccuracy", direction: "higher_is_better" },
    metrics: ["executionAccuracy"],
    variants: [
      {
        variantId: "baseline",
        label: "Baseline",
        gitRef: "refs/heads/main",
        gitSha: "aaaaaaa1111111",
        status: "completed",
        errorMessage: null,
      },
      {
        variantId: "candidate",
        label: "Candidate",
        gitRef: "refs/heads/feature/foo",
        gitSha: "bbbbbbb2222222",
        status: "completed",
        errorMessage: null,
      },
    ],
    model: "gpt-4o",
    comparison: null,
    execution: { repetitions: 1, caseConcurrency: 4 },
    createdAt: "2024-05-02T01:00:00.000Z",
    startedAt: null,
    completedAt: null,
    errorMessage: null,
    ...overrides,
  };
}

function makeWorkspaceData(
  overrides: Partial<ExperimentWorkspaceData> = {},
): ExperimentWorkspaceData {
  return {
    repository: { id: "repo-1", name: "acme/widgets" },
    experiments: [makeExperiment()],
    runs: [makeRun()],
    error: null,
    ...overrides,
  };
}

describe("NewComparisonPanel", () => {
  it("renders nothing when closed", () => {
    const { container } = render(
      <NewComparisonPanel
        open={false}
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders the panel with default base/compare refs derived from the latest run", () => {
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("New git comparison")).toBeInTheDocument();
    expect(screen.getByText("Base")).toBeInTheDocument();
    expect(screen.getByText("Compare")).toBeInTheDocument();
    expect(screen.getByDisplayValue("main")).toBeInTheDocument();
    expect(screen.getByDisplayValue("feature/foo")).toBeInTheDocument();
  });

  it("pre-selects the experiment's primary metric", () => {
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    const primaryMetricCheckbox = screen.getByRole("checkbox", { name: "executionAccuracy" });
    expect(primaryMetricCheckbox).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "latencyMs" })).not.toBeChecked();
  });

  it("toggles a metric checkbox on and off", async () => {
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    const latencyCheckbox = screen.getByRole("checkbox", { name: "latencyMs" });
    await userEvent.click(latencyCheckbox);
    expect(latencyCheckbox).toBeChecked();

    await userEvent.click(latencyCheckbox);
    expect(latencyCheckbox).not.toBeChecked();
  });

  it("filters ref options as the user types in a ref picker", async () => {
    const runs = [
      makeRun({
        variants: [
          { variantId: "a", label: "a", gitRef: "refs/heads/main", gitSha: "aaa1111", status: "completed", errorMessage: null },
          { variantId: "b", label: "b", gitRef: "refs/heads/release/v2", gitSha: "bbb2222", status: "completed", errorMessage: null },
        ],
      }),
    ];
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData({ runs })}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    const baseSection = within(screen.getByText("Base").parentElement as HTMLElement);
    const baseInput = baseSection.getByPlaceholderText("Branch, tag, or commit");
    await userEvent.clear(baseInput);
    await userEvent.type(baseInput, "release");

    expect(baseSection.getByRole("button", { name: "release/v2" })).toBeInTheDocument();
    expect(baseSection.queryByRole("button", { name: "main" })).not.toBeInTheDocument();
  });

  it("selects a ref option by clicking it in the list", async () => {
    const runs = [
      makeRun({
        variants: [
          { variantId: "a", label: "a", gitRef: "refs/heads/main", gitSha: "aaa1111", status: "completed", errorMessage: null },
          { variantId: "b", label: "b", gitRef: "refs/heads/develop", gitSha: "bbb2222", status: "completed", errorMessage: null },
        ],
      }),
    ];
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData({ runs })}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "develop" }));
    expect(screen.getAllByDisplayValue("develop").length).toBeGreaterThan(0);
  });

  it("calls onClose when the Cancel button is clicked", async () => {
    const onClose = vi.fn();
    render(
      <NewComparisonPanel
        open
        onClose={onClose}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("submits the selected experiment, refs, and metrics", async () => {
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={onSubmit}
      />,
    );

    await userEvent.click(screen.getByRole("button", { name: "Run comparison" }));

    expect(onSubmit).toHaveBeenCalledWith({
      experimentId: "exp-1",
      before: "main",
      after: "feature/foo",
      metrics: ["executionAccuracy"],
    });
  });

  it("shows a 'Starting…' label and disables actions while submitting", () => {
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData()}
        projectId="repo-1"
        onSubmit={vi.fn()}
        submitting
      />,
    );

    expect(screen.getByRole("button", { name: "Starting…" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Cancel" })).toBeDisabled();
  });

  it("disables submit and shows a placeholder message when there are no experiments", () => {
    render(
      <NewComparisonPanel
        open
        onClose={vi.fn()}
        data={makeWorkspaceData({ experiments: [], runs: [] })}
        projectId="repo-1"
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByText("Select an experiment to choose metrics.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run comparison" })).toBeDisabled();
  });
});
