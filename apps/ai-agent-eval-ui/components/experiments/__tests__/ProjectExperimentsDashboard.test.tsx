import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ProjectExperimentsDashboard } from "../ProjectExperimentsDashboard";
import type {
  EvaluationCase,
  EvaluationRun,
  ExperimentsDashboardData,
} from "@/types/experiments";

function formatPercent(value: number) {
  return `${Math.round(value * 100)}%`;
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: value < 1 ? 3 : 2,
    maximumFractionDigits: value < 1 ? 4 : 2,
  }).format(value);
}

function formatMs(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0 ms";
  if (value < 1000) return `${Math.round(value).toLocaleString()} ms`;
  return `${(value / 1000).toFixed(2)} s`;
}

function makeSpanBreakdown() {
  return { total: 5, tool: 2, retriever: 1, llm: 2, chain: 0 };
}

function makeCase(overrides: Partial<EvaluationCase> = {}): EvaluationCase {
  return {
    id: "case-1",
    traceId: "trace-1",
    sessionId: "session-1",
    comparisonKey: "q-shared",
    exampleId: "Q1",
    databaseId: "db1",
    question: "How many users signed up?",
    groundTruthSql: "SELECT COUNT(*) FROM users;",
    agentGeneratedSql: "SELECT COUNT(id) FROM users;",
    executionResult: "Failed",
    exactMatchResult: "Failed",
    softMatchScore: 0.4,
    sqlValidity: "Valid",
    failureType: "wrong-aggregation",
    errorCategory: "Wrong aggregation",
    retryAttempts: 1,
    toolCallsUsed: ["sql_executor"],
    traceLink: "/dashboard/trace/1",
    spanBreakdown: makeSpanBreakdown(),
    finalAnswer: "There are 40 users.",
    latencyMs: 1200,
    costUsd: 0.002,
    reviewerNotes: "Needs re-check",
    annotationStatus: "Pending",
    createdAt: "2024-05-10T00:00:00.000Z",
    tags: [],
    toolCallSuccessRate: 0.5,
    traceCoverage: 0.8,
    ...overrides,
  };
}

function makeRun(overrides: Partial<EvaluationRun> = {}): EvaluationRun {
  return {
    id: "run-a",
    runName: "Run Alpha",
    datasetName: "Core dataset",
    benchmarkType: "BIRD",
    modelUsed: "gpt-4o",
    agentVersion: "v1.2.0",
    promptVersion: "v1",
    evaluationStrategy: "execution-match",
    totalExamples: 2,
    passed: 1,
    failed: 1,
    executionAccuracy: 0.5,
    exactMatch: 0.5,
    softMatchF1: 0.7,
    latencyAvgMs: 750,
    costUsd: 0.0025,
    createdBy: { name: "Ada Lovelace", email: "ada@example.com" },
    createdAt: "2024-05-10T00:00:00.000Z",
    runStatus: "completed",
    traceCoverage: 0.9,
    toolCallSuccessRate: 0.8,
    hallucinationScore: 0.05,
    sqlValidityScore: 0.95,
    schemaLinkingScore: 0.85,
    retryCount: 1,
    failureCategoryDistribution: [{ category: "Wrong aggregation", count: 1 }],
    annotationCoverage: 0.5,
    reviewerStatus: "Needs review",
    cases: [
      makeCase(),
      makeCase({
        id: "case-2",
        comparisonKey: "only-in-a",
        exampleId: "Q2",
        databaseId: "db2",
        question: "List all products",
        groundTruthSql: null,
        agentGeneratedSql: null,
        executionResult: "Passed",
        exactMatchResult: "Passed",
        softMatchScore: 1,
        sqlValidity: "Unknown",
        errorCategory: "None",
        retryAttempts: 0,
        toolCallsUsed: [],
        finalAnswer: "Here are the products.",
        latencyMs: 300,
        costUsd: 0.0005,
        reviewerNotes: "",
        annotationStatus: "Reviewed",
      }),
    ],
    ...overrides,
  };
}

function makeDashboardData(
  overrides: Partial<ExperimentsDashboardData> = {},
): ExperimentsDashboardData {
  const runA = makeRun();
  const runB = makeRun({
    id: "run-b",
    runName: "Run Beta",
    datasetName: "Other dataset",
    benchmarkType: "Spider",
    modelUsed: "gpt-4o-mini",
    promptVersion: "v2",
    createdAt: "2024-05-01T00:00:00.000Z",
    runStatus: "reviewed",
    reviewerStatus: "Reviewed",
    cases: [
      makeCase({
        id: "case-b-1",
        comparisonKey: "q-shared",
        exampleId: "Q1",
        agentGeneratedSql: "SELECT COUNT(id) FROM users WHERE active = 1;",
        executionResult: "Passed",
        exactMatchResult: "Passed",
      }),
      makeCase({
        id: "case-b-2",
        comparisonKey: "only-in-b",
        exampleId: "Q3",
        databaseId: "db3",
      }),
    ],
  });

  return {
    projectId: "project-1",
    projectName: "Acme project",
    runs: [runA, runB],
    summary: {
      totalRuns: 2,
      bestEmScore: 0.82,
      bestExecutionAccuracy: 0.91,
      latestRun: "Run Alpha",
      averageCost: 0.0125,
      averageLatencyMs: 850,
      failureRateTrend: [
        { label: "Run 1", value: 0.1 },
        { label: "Run 2", value: 0.2 },
      ],
      mostCommonFailureType: "Wrong aggregation",
    },
    filterOptions: {
      datasets: ["Core dataset", "Other dataset"],
      models: ["gpt-4o", "gpt-4o-mini"],
      benchmarks: ["BIRD", "Spider"],
      promptVersions: ["v1", "v2"],
    },
    ...overrides,
  };
}

function getRunsTable() {
  return screen.getAllByRole("table")[0] as HTMLElement;
}

function getCaseListPanel() {
  return screen.getByText("Case-by-case results").closest("section")!.parentElement as HTMLElement;
}

describe("ProjectExperimentsDashboard", () => {
  beforeEach(() => {
    window.HTMLElement.prototype.scrollIntoView = vi.fn();
    URL.createObjectURL = vi.fn(() => "blob:mock-url");
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("shows an empty state when there are no evaluation runs", () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData({ runs: [] })} />);

    expect(screen.getByText("No evaluation runs yet")).toBeInTheDocument();
  });

  it("renders summary cards with formatted values", () => {
    const data = makeDashboardData();
    render(<ProjectExperimentsDashboard data={data} />);

    expect(screen.getByText("Total runs")).toBeInTheDocument();
    const totalRunsCard = screen.getByText("Total runs").closest("article") as HTMLElement;
    expect(within(totalRunsCard).getByText("2")).toBeInTheDocument();
    expect(screen.getByText(formatPercent(data.summary.bestEmScore))).toBeInTheDocument();
    expect(screen.getByText(formatPercent(data.summary.bestExecutionAccuracy))).toBeInTheDocument();
    const latestRunCard = screen.getByText("Latest run").closest("article") as HTMLElement;
    expect(within(latestRunCard).getByText("Run Alpha")).toBeInTheDocument();
    expect(screen.getAllByText(formatCurrency(data.summary.averageCost)).length).toBeGreaterThan(0);
    expect(screen.getByText(formatMs(data.summary.averageLatencyMs))).toBeInTheDocument();
    const failureCard = screen.getByText("Most common failure").closest("article") as HTMLElement;
    expect(within(failureCard).getByText("Wrong aggregation")).toBeInTheDocument();
  });

  it("renders a table row for every run with its dataset, model, and status", () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const runsTable = getRunsTable();
    expect(within(runsTable).getByText("Run Alpha")).toBeInTheDocument();
    expect(within(runsTable).getByText("Run Beta")).toBeInTheDocument();
    expect(within(runsTable).getAllByText("Core dataset").length).toBeGreaterThan(0);
    expect(within(runsTable).getAllByText("Other dataset").length).toBeGreaterThan(0);
    expect(within(runsTable).getByText("gpt-4o")).toBeInTheDocument();
    expect(within(runsTable).getByText("gpt-4o-mini")).toBeInTheDocument();
  });

  it("filters the run list by the search box", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const runsTable = getRunsTable();
    const search = screen.getByPlaceholderText("Search runs, datasets, models");
    await userEvent.type(search, "Beta");

    expect(within(runsTable).getByText("Run Beta")).toBeInTheDocument();
    expect(within(runsTable).queryByText("Run Alpha")).not.toBeInTheDocument();
  });

  it("cycles the sort order through all four keys back to the start", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const sortButton = screen.getByRole("button", { name: /Sort:/ });
    expect(sortButton).toHaveTextContent("Sort: Created date");

    await userEvent.click(sortButton);
    expect(sortButton).toHaveTextContent("Sort: EM");

    await userEvent.click(sortButton);
    expect(sortButton).toHaveTextContent("Sort: Execution");

    await userEvent.click(sortButton);
    expect(sortButton).toHaveTextContent("Sort: Latency");

    await userEvent.click(sortButton);
    expect(sortButton).toHaveTextContent("Sort: Created date");
  });

  it("selects a run by clicking its row and shows its detail section", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    await userEvent.click(screen.getByText("Run Beta"));

    const detailHeadings = screen.getAllByRole("heading", { name: "Run Beta" });
    expect(detailHeadings.length).toBeGreaterThan(0);
  });

  it("shows a comparison section once two runs are selected, with improvement/regression counts", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const runsTable = getRunsTable();
    const rowAlpha = within(runsTable).getByText("Run Alpha").closest("tr") as HTMLElement;
    const rowBeta = within(runsTable).getByText("Run Beta").closest("tr") as HTMLElement;

    const compareButton = screen.getByRole("button", { name: /Compare Runs/ });
    expect(compareButton).toBeDisabled();

    await userEvent.click(within(rowAlpha).getByRole("checkbox"));
    await userEvent.click(within(rowBeta).getByRole("checkbox"));

    expect(screen.getAllByText("2 runs selected").length).toBeGreaterThan(0);
    expect(compareButton).not.toBeDisabled();

    await userEvent.click(compareButton);

    expect(screen.getByText("Run comparison")).toBeInTheDocument();
    expect(screen.getByText("Improvements")).toBeInTheDocument();
    expect(screen.getByText("Regressions")).toBeInTheDocument();
    // The shared case (Q1) flips from Failed (Run Alpha) to Passed (Run Beta): one improvement.
    const improvementsCard = screen.getByText("Improvements").closest("article") as HTMLElement;
    expect(within(improvementsCard).getByText("1")).toBeInTheDocument();
  });

  it("shows the case-by-case table for the active run and lets you select a case", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const caseListPanel = getCaseListPanel();
    expect(within(caseListPanel).getByText("2 / 2 cases")).toBeInTheDocument();
    expect(within(caseListPanel).getByText("Q1")).toBeInTheDocument();
    expect(within(caseListPanel).getByText("Q2")).toBeInTheDocument();

    await userEvent.click(within(caseListPanel).getByText("Q2"));

    expect(screen.getByRole("heading", { name: "Q2" })).toBeInTheDocument();
    expect(screen.getByText("Here are the products.")).toBeInTheDocument();
  });

  it("filters cases by the case search box", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const caseListPanel = getCaseListPanel();
    const caseSearch = screen.getByPlaceholderText("Search by question text or example id");
    await userEvent.type(caseSearch, "products");

    expect(within(caseListPanel).getByText("1 / 2 cases")).toBeInTheDocument();
    expect(within(caseListPanel).getByText("Q2")).toBeInTheDocument();
    expect(within(caseListPanel).queryByText("Q1")).not.toBeInTheDocument();
  });

  it("filters to failed cases only", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const caseListPanel = getCaseListPanel();
    await userEvent.click(screen.getByRole("button", { name: "Failed cases only" }));

    expect(within(caseListPanel).getByText("1 / 2 cases")).toBeInTheDocument();
    expect(within(caseListPanel).getByText("Q1")).toBeInTheDocument();
    expect(within(caseListPanel).queryByText("Q2")).not.toBeInTheDocument();
  });

  it("filters cases by failure category", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const caseListPanel = getCaseListPanel();
    const failureSelect = screen.getByDisplayValue("All failures");
    await userEvent.selectOptions(failureSelect, "Wrong aggregation");

    expect(within(caseListPanel).getByText("1 / 2 cases")).toBeInTheDocument();
    expect(within(caseListPanel).getByText("Q1")).toBeInTheDocument();
    expect(within(caseListPanel).queryByText("Q2")).not.toBeInTheDocument();
  });

  it("shows 'No SQL recorded for this case.' when a case has no SQL", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    await userEvent.click(screen.getByText("Q2"));

    expect(screen.getAllByText("No SQL recorded for this case.").length).toBe(2);
  });

  it("shows 'No tool calls captured.' when a case used no tools", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    await userEvent.click(screen.getByText("Q2"));

    expect(screen.getByText("No tool calls captured.")).toBeInTheDocument();
  });

  it("shows a 'no cases match' message when filters exclude every case", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const caseSearch = screen.getByPlaceholderText("Search by question text or example id");
    await userEvent.type(caseSearch, "nonexistent-question-text");

    expect(screen.getByText("No benchmark cases match the current filters.")).toBeInTheDocument();
    expect(screen.getByText("Select a benchmark case")).toBeInTheDocument();
  });

  it("exports results without throwing when the Export Results button is clicked", async () => {
    render(<ProjectExperimentsDashboard data={makeDashboardData()} />);

    const exportButtons = screen.getAllByRole("button", { name: /Export Results/ });
    await userEvent.click(exportButtons[0]);

    expect(URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:mock-url");
  });
});
