import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { ComparisonWorkspace } from "../ComparisonWorkspace";
import type {
  ExperimentCase,
  ExperimentCaseComparison,
  RepositoryExperimentRun,
} from "@/types/repository-experiments";

function makeCase(overrides: Partial<ExperimentCase> = {}): ExperimentCase {
  return {
    id: "case-1",
    input: { question: "How many users signed up?" },
    expected: "42",
    output: "42",
    score: 1,
    passed: true,
    latencyMs: 400,
    tokens: { prompt: 100, completion: 20, total: 120, source: "provider" },
    ...overrides,
  };
}

function makeCaseComparison(
  overrides: Partial<ExperimentCaseComparison> = {},
): ExperimentCaseComparison {
  return {
    caseId: "case-1",
    status: "improved",
    scoreDelta: 0.2,
    latencyDeltaMs: -100,
    totalTokensDelta: -20,
    costDeltaUsd: -0.001,
    baseline: makeCase({ id: "case-1-baseline", score: 0.6, passed: false, latencyMs: 900 }),
    candidate: makeCase({ id: "case-1-candidate", score: 0.8, passed: true, latencyMs: 800 }),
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
    metrics: ["executionAccuracy", "latencyMs", "totalTokens"],
    variants: [
      {
        variantId: "baseline",
        label: "Baseline",
        gitRef: "refs/heads/main",
        gitSha: "aaaaaaa1111111",
        commitMessage: "Baseline commit",
        authorName: "Jane Doe",
        committedAt: "2024-05-01T00:00:00.000Z",
        status: "completed",
        result: null,
        errorMessage: null,
      },
      {
        variantId: "candidate",
        label: "Candidate",
        gitRef: "refs/heads/feature/faster-retrieval",
        gitSha: "bbbbbbb2222222",
        commitMessage: "Candidate commit",
        authorName: "John Roe",
        committedAt: "2024-05-02T00:00:00.000Z",
        status: "completed",
        result: null,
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
      metrics: [
        { metric: "latencyMs", baseline: 900, candidate: 800, delta: -100, deltaPct: -11.1 },
        { metric: "totalTokens", baseline: 500, candidate: 480, delta: -20, deltaPct: -4 },
      ],
      guardrails: [
        { metric: "hallucination", baselineValue: 0.1, candidateValue: 0.05, delta: -0.05, threshold: 0.2, passed: true },
        { metric: "toxicity", baselineValue: 0, candidateValue: 0, delta: 0, threshold: 0.1, passed: true },
      ],
      stats: {
        primaryMetric: {
          metric: "total_tokens",
          optimize: "lower",
          nPaired: 30,
          nMissingA: 0,
          nMissingB: 0,
          meanDelta: -100,
          meanA: 200,
          meanB: 100,
          winRate: 0,
          lossRate: 1,
          tieRate: 0,
          bootstrapCI: {
            mean: -100,
            lo: -110,
            hi: -90,
            samples: 2000,
            alpha: 0.05,
          },
          significant: true,
          direction: "improved",
        },
        quality: {
          nPaired: 30,
          nMissingA: 0,
          nMissingB: 0,
          meanDelta: 0,
          meanA: 0.9,
          meanB: 0.9,
          winRate: 0,
          lossRate: 0,
          tieRate: 1,
          bootstrapCI: {
            mean: 0,
            lo: 0,
            hi: 0,
            samples: 2000,
            alpha: 0.05,
          },
          significant: false,
          direction: "inconclusive",
        },
      },
      conclusion: "Candidate improves execution accuracy.",
    },
    caseComparisons: [
      makeCaseComparison(),
      makeCaseComparison({ caseId: "case-2", status: "regressed" }),
      makeCaseComparison({ caseId: "case-3", status: "unchanged" }),
    ],
    guardrailResults: [],
    execution: { repetitions: 1, caseConcurrency: 4 },
    createdAt: "2024-05-02T01:00:00.000Z",
    startedAt: "2024-05-02T00:30:00.000Z",
    completedAt: "2024-05-02T01:00:00.000Z",
    errorMessage: null,
    ...overrides,
  };
}

describe("ComparisonWorkspace", () => {
  it("renders the git context bar and run summary strip for a completed comparison", () => {
    const run = makeRun();
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" repositoryName="acme/widgets" />);

    expect(screen.getByText("Core experiment")).toBeInTheDocument();
    expect(screen.getByText("Winner: Compare")).toBeInTheDocument();
    expect(screen.getByText(/3 improved/)).toBeInTheDocument();
    expect(screen.getByText(/1 regressed/)).toBeInTheDocument();
    expect(screen.getByText("Guardrails 2/2")).toBeInTheDocument();
    expect(screen.getByText("Significant improvement")).toBeInTheDocument();
    expect(screen.getByText("No significant change")).toBeInTheDocument();
    expect(screen.getByText(/mean Δ -100.0 tokens/)).toBeInTheDocument();
  });

  it("shows a waiting message when the run has no comparison yet", () => {
    const run = makeRun({ comparison: null });
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    expect(
      screen.getByText("Comparison results will appear here when the run finishes."),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Winner:/)).not.toBeInTheDocument();
  });

  it("shows the run error message when present", () => {
    const run = makeRun({ errorMessage: "Worktree setup failed" });
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    expect(screen.getByText("Worktree setup failed")).toBeInTheDocument();
  });

  it("renders baseline and candidate metric columns for the selected case", () => {
    const run = makeRun();
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    expect(screen.getByText("1 of 3 inputs")).toBeInTheDocument();
    expect(screen.getAllByText("Passed")).toHaveLength(1);
    expect(screen.getAllByText("Failed")).toHaveLength(1);
  });

  it("navigates to the next and previous case using the arrow buttons", async () => {
    const run = makeRun();
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    const previousButton = screen.getByRole("button", { name: "Previous input" });
    const nextButton = screen.getByRole("button", { name: "Next input" });
    expect(previousButton).toBeDisabled();

    await userEvent.click(nextButton);
    expect(screen.getByText("2 of 3 inputs")).toBeInTheDocument();
    expect(previousButton).not.toBeDisabled();

    await userEvent.click(previousButton);
    expect(screen.getByText("1 of 3 inputs")).toBeInTheDocument();
  });

  it("filters cases by status and resets to the first matching case", async () => {
    const run = makeRun();
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    const filterSelect = screen.getByLabelText("Filter");
    await userEvent.selectOptions(filterSelect, "regressed");

    expect(screen.getByText("1 of 1 inputs")).toBeInTheDocument();
  });

  it("shows an empty state when no cases match the filter", async () => {
    const run = makeRun({ caseComparisons: [] });
    render(<ComparisonWorkspace run={run} experimentName="Core experiment" />);

    expect(screen.getByText("0 of 0 inputs")).toBeInTheDocument();
    expect(screen.getByText("No comparisons available")).toBeInTheDocument();
  });

  it("shows the input/expected/output details for the selected case", () => {
    const run = makeRun();
    const { container } = render(
      <ComparisonWorkspace run={run} experimentName="Core experiment" />,
    );

    const detailsSections = container.querySelectorAll("details");
    expect(detailsSections).toHaveLength(2);
    for (const details of detailsSections) {
      expect(within(details as HTMLElement).getByText("Input")).toBeInTheDocument();
      expect(within(details as HTMLElement).getByText("Expected")).toBeInTheDocument();
      expect(within(details as HTMLElement).getByText("Output")).toBeInTheDocument();
    }
  });
});
