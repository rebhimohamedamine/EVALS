import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ExperimentCatalog } from "../ExperimentCatalog";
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
    comparison: {
      winner: "candidate",
      valid: true,
      primaryMetric: {
        name: "executionAccuracy",
        direction: "higher",
        baseline: 0.6,
        candidate: 0.8,
        delta: 0.2,
        deltaPct: 33.3,
      },
      summary: { improved: 3, regressed: 1, unchanged: 1, missing: 0 },
      metrics: [],
      guardrails: [],
      conclusion: "Candidate wins.",
    },
    execution: { repetitions: 1, caseConcurrency: 4 },
    createdAt: "2024-05-02T01:00:00.000Z",
    startedAt: "2024-05-02T00:30:00.000Z",
    completedAt: "2024-05-02T01:00:00.000Z",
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

describe("ExperimentCatalog", () => {
  it("shows an empty state and triggers onNewComparison when there are no experiments", async () => {
    const onNewComparison = vi.fn();
    render(
      <ExperimentCatalog
        data={makeWorkspaceData({ experiments: [], runs: [] })}
        onCompare={vi.fn()}
        onNewComparison={onNewComparison}
      />,
    );

    expect(screen.getByText("No git comparisons yet")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "+ New comparison" }));
    expect(onNewComparison).toHaveBeenCalledTimes(1);
  });

  it("renders experiment details, dataset, metric direction, and run count", () => {
    render(
      <ExperimentCatalog data={makeWorkspaceData()} onCompare={vi.fn()} onNewComparison={vi.fn()} />,
    );

    expect(screen.getByText("Core experiment")).toBeInTheDocument();
    expect(screen.getByText("Dataset: Core dataset")).toBeInTheDocument();
    expect(screen.getByText("Higher is better")).toBeInTheDocument();
    expect(screen.getByText("1 run")).toBeInTheDocument();
    expect(screen.getByText("Compare winner")).toBeInTheDocument();
  });

  it("pluralizes the run count for multiple runs", () => {
    const runs = [makeRun({ id: "run-1" }), makeRun({ id: "run-2" })];
    render(
      <ExperimentCatalog
        data={makeWorkspaceData({ runs })}
        onCompare={vi.fn()}
        onNewComparison={vi.fn()}
      />,
    );

    expect(screen.getByText("2 runs")).toBeInTheDocument();
  });

  it("shows 'No runs yet' and disables the compare button when an experiment has no runs", () => {
    render(
      <ExperimentCatalog
        data={makeWorkspaceData({ runs: [] })}
        onCompare={vi.fn()}
        onNewComparison={vi.fn()}
      />,
    );

    expect(screen.getByText("No runs yet")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /View comparison/ })).toBeDisabled();
  });

  it("calls onCompare with the latest run id when 'View comparison' is clicked", async () => {
    const onCompare = vi.fn();
    render(
      <ExperimentCatalog data={makeWorkspaceData()} onCompare={onCompare} onNewComparison={vi.fn()} />,
    );

    await userEvent.click(screen.getByRole("button", { name: /View comparison/ }));
    expect(onCompare).toHaveBeenCalledWith("run-1");
  });

  it("shows an 'inconclusive' status for a completed run whose comparison winner is inconclusive", () => {
    const run = makeRun({
      comparison: {
        winner: "inconclusive",
        valid: true,
        primaryMetric: {
          name: "executionAccuracy",
          direction: "higher",
          baseline: 0.6,
          candidate: 0.6,
          delta: 0,
          deltaPct: 0,
        },
        summary: { improved: 0, regressed: 0, unchanged: 5, missing: 0 },
        metrics: [],
        guardrails: [],
        conclusion: "No significant difference.",
      },
    });
    render(
      <ExperimentCatalog
        data={makeWorkspaceData({ runs: [run] })}
        onCompare={vi.fn()}
        onNewComparison={vi.fn()}
      />,
    );

    expect(screen.getByText("inconclusive")).toBeInTheDocument();
  });

  it("renders the base/compare git ref row when the latest run has 2+ variants", () => {
    render(
      <ExperimentCatalog data={makeWorkspaceData()} onCompare={vi.fn()} onNewComparison={vi.fn()} />,
    );

    expect(screen.getByText("main")).toBeInTheDocument();
    expect(screen.getByText("feature/foo")).toBeInTheDocument();
  });
});
