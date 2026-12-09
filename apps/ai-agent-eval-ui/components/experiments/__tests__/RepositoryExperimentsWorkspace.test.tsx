import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RepositoryExperimentsWorkspace } from "../RepositoryExperimentsWorkspace";
import {
  fetchExperimentWorkspace,
  startExperimentRun,
} from "@/lib/api/repository-experiments";
import type {
  ExperimentWorkspaceData,
  RepositoryExperimentRun,
  RepositoryExperimentSummary,
} from "@/types/repository-experiments";

const startOperation = vi.fn(() => "job-1");
const finishOperation = vi.fn();
const failOperation = vi.fn();

vi.mock("@/components/progress/ProgressJobsProvider", () => ({
  useProgressJobs: () => ({
    startOperation,
    finishOperation,
    failOperation,
  }),
}));

vi.mock("@/lib/api/repository-experiments", () => ({
  fetchExperimentWorkspace: vi.fn(),
  startExperimentRun: vi.fn(),
}));

vi.mock("@/components/experiments/ExperimentCatalog", () => ({
  ExperimentCatalog: ({
    data,
    onCompare,
    onNewComparison,
  }: {
    data: ExperimentWorkspaceData;
    onCompare: (runId: string) => void;
    onNewComparison: () => void;
  }) => (
    <div data-test="experiment-catalog">
      <span>{data.experiments.length} experiments</span>
      <button
        type="button"
        onClick={() => onCompare(data.runs[data.runs.length - 1]?.id ?? "")}
      >
        Stub compare
      </button>
      <button type="button" onClick={onNewComparison}>
        Stub new comparison
      </button>
    </div>
  ),
}));

vi.mock("@/components/experiments/ComparisonWorkspace", () => ({
  ComparisonWorkspace: ({
    run,
    experimentName,
  }: {
    run: RepositoryExperimentRun;
    experimentName: string;
  }) => (
    <div data-test="comparison-workspace">
      Comparing {experimentName} (run {run.id})
    </div>
  ),
}));

vi.mock("@/components/experiments/NewComparisonPanel", () => ({
  NewComparisonPanel: ({
    open,
    onSubmit,
    onClose,
  }: {
    open: boolean;
    onSubmit: (input: {
      experimentId: string;
      before: string;
      after: string;
      metrics: string[];
    }) => Promise<void>;
    onClose: () => void;
  }) =>
    open ? (
      <div data-test="new-comparison-panel">
        <button
          type="button"
          onClick={() => {
            // The real panel doesn't await/catch onSubmit either; swallow a rejection
            // here so this stub's click handler doesn't produce an unhandled rejection
            // while we still assert on failOperation below.
            onSubmit({
              experimentId: "exp-1",
              before: "main",
              after: "feature/foo",
              metrics: [],
            }).catch(() => undefined);
          }}
        >
          Stub submit
        </button>
        <button type="button" onClick={onClose}>
          Stub close
        </button>
      </div>
    ) : null,
}));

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

describe("RepositoryExperimentsWorkspace", () => {
  beforeEach(() => {
    vi.mocked(fetchExperimentWorkspace).mockReset();
    vi.mocked(startExperimentRun).mockReset();
    startOperation.mockClear();
    finishOperation.mockClear();
    failOperation.mockClear();
  });

  afterEach(() => {
    vi.clearAllMocks();
  });

  it("shows an error banner when the initial data has an error", () => {
    const data = makeWorkspaceData({ error: "Backend unreachable", runs: [], experiments: [] });
    render(<RepositoryExperimentsWorkspace data={data} projectId="repo-1" />);

    expect(screen.getByText("Experiments could not be loaded")).toBeInTheDocument();
    expect(screen.getByText("Backend unreachable")).toBeInTheDocument();
  });

  it("defaults to the compare tab when a run already exists", () => {
    render(<RepositoryExperimentsWorkspace data={makeWorkspaceData()} projectId="repo-1" />);

    expect(screen.getByTestId("comparison-workspace")).toBeInTheDocument();
    expect(screen.queryByTestId("experiment-catalog")).not.toBeInTheDocument();
  });

  it("defaults to the experiments tab when there are no runs", () => {
    render(
      <RepositoryExperimentsWorkspace data={makeWorkspaceData({ runs: [] })} projectId="repo-1" />,
    );

    expect(screen.getByTestId("experiment-catalog")).toBeInTheDocument();
    expect(screen.queryByTestId("comparison-workspace")).not.toBeInTheDocument();
  });

  it("switches between the experiments and compare tabs", async () => {
    render(<RepositoryExperimentsWorkspace data={makeWorkspaceData()} projectId="repo-1" />);

    await userEvent.click(screen.getByRole("button", { name: "experiments" }));
    expect(screen.getByTestId("experiment-catalog")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "compare" }));
    expect(screen.getByTestId("comparison-workspace")).toBeInTheDocument();
  });

  it("opens the new comparison panel from the header button", async () => {
    render(
      <RepositoryExperimentsWorkspace data={makeWorkspaceData({ runs: [] })} projectId="repo-1" />,
    );

    expect(screen.queryByTestId("new-comparison-panel")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "+ New comparison" }));
    expect(screen.getByTestId("new-comparison-panel")).toBeInTheDocument();
  });

  it("switches to the compare tab and selects the run when onCompare is triggered", async () => {
    const runA = makeRun({ id: "run-a" });
    const runB = makeRun({ id: "run-b" });
    render(
      <RepositoryExperimentsWorkspace
        data={makeWorkspaceData({ runs: [runA, runB] })}
        projectId="repo-1"
      />,
    );

    // Defaults to the compare tab (showing runA) since a run already exists.
    expect(screen.getByText(/run run-a/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "experiments" }));
    expect(screen.getByTestId("experiment-catalog")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Stub compare" }));

    expect(screen.getByTestId("comparison-workspace")).toBeInTheDocument();
    expect(screen.getByText(/run run-b/)).toBeInTheDocument();
  });

  it("starts a comparison, refreshes data, and switches to the compare tab on success", async () => {
    const refreshedRun = makeRun({ id: "run-2" });
    vi.mocked(fetchExperimentWorkspace).mockResolvedValue(
      makeWorkspaceData({ runs: [refreshedRun] }),
    );
    vi.mocked(startExperimentRun).mockResolvedValue({ run: refreshedRun });

    render(
      <RepositoryExperimentsWorkspace data={makeWorkspaceData({ runs: [] })} projectId="repo-1" />,
    );

    await userEvent.click(screen.getByRole("button", { name: "+ New comparison" }));
    await userEvent.click(screen.getByRole("button", { name: "Stub submit" }));

    expect(startExperimentRun).toHaveBeenCalledWith("repo-1", "exp-1", {
      before: "main",
      after: "feature/foo",
    });
    expect(fetchExperimentWorkspace).toHaveBeenCalledWith("repo-1");
    expect(startOperation).toHaveBeenCalledTimes(1);
    expect(finishOperation).toHaveBeenCalledWith("job-1");
    expect(failOperation).not.toHaveBeenCalled();

    expect(screen.getByTestId("comparison-workspace")).toBeInTheDocument();
    expect(screen.getByText(/run run-2/)).toBeInTheDocument();
    expect(screen.queryByTestId("new-comparison-panel")).not.toBeInTheDocument();
  });

  it("reports a failed operation when starting a comparison fails, without finishing it", async () => {
    vi.mocked(startExperimentRun).mockRejectedValue(new Error("Worktree setup failed"));

    render(
      <RepositoryExperimentsWorkspace data={makeWorkspaceData({ runs: [] })} projectId="repo-1" />,
    );

    await userEvent.click(screen.getByRole("button", { name: "+ New comparison" }));
    await userEvent.click(screen.getByRole("button", { name: "Stub submit" }));

    expect(failOperation).toHaveBeenCalledWith("job-1", "Worktree setup failed");
    expect(finishOperation).not.toHaveBeenCalled();
    // The panel stays open since the submit rejected.
    expect(screen.getByTestId("new-comparison-panel")).toBeInTheDocument();
  });

  describe("polling active runs", () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });

    afterEach(() => {
      vi.useRealTimers();
    });

    it("polls while a run is running and stops once it completes", async () => {
      const running = makeRun({ id: "run-1", status: "running" });
      const done = makeRun({ id: "run-1", status: "completed" });
      vi.mocked(fetchExperimentWorkspace).mockResolvedValue(
        makeWorkspaceData({ runs: [done] }),
      );

      render(
        <RepositoryExperimentsWorkspace
          data={makeWorkspaceData({ runs: [running] })}
          projectId="repo-1"
        />,
      );

      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(fetchExperimentWorkspace).toHaveBeenCalledTimes(1);

      await act(() => vi.advanceTimersByTimeAsync(30000));
      expect(fetchExperimentWorkspace).toHaveBeenCalledTimes(1);
    });

    it("keeps polling while the run is still running", async () => {
      const running = makeRun({ id: "run-1", status: "running" });
      vi.mocked(fetchExperimentWorkspace).mockResolvedValue(
        makeWorkspaceData({ runs: [running] }),
      );

      render(
        <RepositoryExperimentsWorkspace
          data={makeWorkspaceData({ runs: [running] })}
          projectId="repo-1"
        />,
      );

      await act(() => vi.advanceTimersByTimeAsync(9000));
      expect(fetchExperimentWorkspace).toHaveBeenCalledTimes(3);
    });

    it("does not poll when every run is terminal", async () => {
      render(<RepositoryExperimentsWorkspace data={makeWorkspaceData()} projectId="repo-1" />);

      await act(() => vi.advanceTimersByTimeAsync(30000));
      expect(fetchExperimentWorkspace).not.toHaveBeenCalled();
    });

    it("keeps the current data when a poll returns an error", async () => {
      const running = makeRun({ id: "run-1", status: "running" });
      vi.mocked(fetchExperimentWorkspace).mockResolvedValue(
        makeWorkspaceData({ runs: [], experiments: [], error: "Backend unreachable" }),
      );

      render(
        <RepositoryExperimentsWorkspace
          data={makeWorkspaceData({ runs: [running] })}
          projectId="repo-1"
        />,
      );

      await act(() => vi.advanceTimersByTimeAsync(3000));
      expect(screen.queryByText("Experiments could not be loaded")).not.toBeInTheDocument();
      expect(screen.getByTestId("comparison-workspace")).toBeInTheDocument();
    });
  });

  it("closes the new comparison panel via the close button", async () => {
    render(
      <RepositoryExperimentsWorkspace data={makeWorkspaceData({ runs: [] })} projectId="repo-1" />,
    );

    await userEvent.click(screen.getByRole("button", { name: "+ New comparison" }));
    expect(screen.getByTestId("new-comparison-panel")).toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Stub close" }));
    expect(screen.queryByTestId("new-comparison-panel")).not.toBeInTheDocument();
  });

  it("shows the project/repository name and experiment count in the header", () => {
    render(
      <RepositoryExperimentsWorkspace
        data={makeWorkspaceData({ runs: [], repository: { id: "repo-1", name: "acme/widgets" } })}
        projectId="repo-1"
      />,
    );

    expect(screen.getByText("acme/widgets")).toBeInTheDocument();
    expect(screen.getByText("Experiments")).toBeInTheDocument();
    expect(screen.getByText("1 experiment")).toBeInTheDocument();
  });
});
