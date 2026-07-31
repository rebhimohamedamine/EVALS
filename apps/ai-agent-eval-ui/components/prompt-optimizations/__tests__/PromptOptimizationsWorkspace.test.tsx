import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PromptOptimizationsWorkspace } from "../PromptOptimizationsWorkspace";
import type {
  PromptOptimizationReport,
  PromptOptimizationsWorkspaceData,
} from "@/types/prompt-optimizations";

const { fetchPromptOptimizationReportMock } = vi.hoisted(() => ({
  fetchPromptOptimizationReportMock: vi.fn(),
}));

vi.mock("@/lib/api/prompt-optimizations", () => ({
  fetchPromptOptimizationReport: fetchPromptOptimizationReportMock,
}));

const reportA: PromptOptimizationReport = {
  id: "report-1",
  projectId: "proj-1",
  label: "Run A",
  algorithm: "MIPROv2",
  bestId: "candidate-3",
  goldenCount: 10,
  baselineScore: 0.5,
  bestScore: 0.82,
  createdAt: "2026-01-01T00:00:00.000Z",
  optimizationId: "opt-1",
  acceptedIterations: [
    {
      iteration: 1,
      beforeId: "candidate-0",
      afterId: "candidate-1",
      beforeScore: 0.5,
      afterScore: 0.6,
      delta: 0.1,
    },
  ],
  parents: {},
  scores: {
    "candidate-3": [
      {
        goldenId: "g1",
        goldenIndex: 0,
        input: "What is the refund policy?",
        expectedOutput: "Refunds within 30 days.",
        actualOutput: "You can request a refund within 30 days.",
        scoresByMetric: { correctness: 0.9 },
        aggregate: 0.9,
        metrics: [],
      },
    ],
  },
  prompts: {
    "candidate-0": { textTemplate: "Base prompt text" },
    "candidate-3": {
      messagesTemplate: [
        { role: "system", content: "You are a helpful assistant." },
        { role: "user", content: "{{input}}" },
      ],
    },
  },
};

const reportB: PromptOptimizationReport = {
  id: "report-2",
  projectId: "proj-1",
  label: "Run B",
  algorithm: "GEPA",
  bestId: "candidate-0",
  goldenCount: 4,
  baselineScore: null,
  bestScore: null,
  createdAt: "2026-01-02T00:00:00.000Z",
  optimizationId: "opt-2",
  acceptedIterations: [],
  parents: {},
  scores: {},
  prompts: {
    "candidate-0": { textTemplate: "Other base prompt" },
  },
};

function workspaceData(
  overrides: Partial<PromptOptimizationsWorkspaceData> = {},
): PromptOptimizationsWorkspaceData {
  return {
    reports: [reportA, reportB],
    selected: reportA,
    error: null,
    ...overrides,
  };
}

describe("PromptOptimizationsWorkspace", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders an error banner when the workspace failed to load", () => {
    render(
      <PromptOptimizationsWorkspace
        data={{ reports: [], selected: null, error: "Backend unavailable" }}
      />,
    );

    expect(
      screen.getByText("Prompt optimizations could not be loaded"),
    ).toBeInTheDocument();
    expect(screen.getByText("Backend unavailable")).toBeInTheDocument();
  });

  it("renders an empty state when there are no reports", () => {
    render(
      <PromptOptimizationsWorkspace data={{ reports: [], selected: null, error: null }} />,
    );

    expect(screen.getByText("No prompt optimization reports yet")).toBeInTheDocument();
  });

  it("renders the stats, prompts and iteration tables for the selected report", () => {
    render(<PromptOptimizationsWorkspace data={workspaceData()} />);

    expect(screen.getByText("MIPROv2")).toBeInTheDocument();
    expect(screen.getAllByText("0.500")).toHaveLength(2); // baseline score stat + iteration before score
    expect(screen.getByText("0.820")).toBeInTheDocument();
    expect(screen.getByText("+0.320")).toBeInTheDocument();

    expect(screen.getByText("Base prompt text")).toBeInTheDocument();
    expect(
      screen.getByText("system: You are a helpful assistant. user: {{input}}"),
    ).toBeInTheDocument();

    expect(screen.getByText("candidate-0 → candidate-1")).toBeInTheDocument();
    expect(screen.getByText("+0.100")).toBeInTheDocument();

    expect(screen.getByText("What is the refund policy?")).toBeInTheDocument();
    expect(screen.getByText("You can request a refund within 30 days.")).toBeInTheDocument();
  });

  it("shows a placeholder when there are no accepted iterations", () => {
    render(
      <PromptOptimizationsWorkspace
        data={workspaceData({ selected: reportB })}
      />,
    );

    expect(
      screen.getByText("No mutation beat the baseline — the original prompt stayed the winner."),
    ).toBeInTheDocument();
    expect(screen.getAllByText("—").length).toBeGreaterThan(0);
  });

  it("loads a different report when selecting it from the dropdown", async () => {
    fetchPromptOptimizationReportMock.mockResolvedValue(reportB);

    render(<PromptOptimizationsWorkspace data={workspaceData()} />);

    await userEvent.selectOptions(screen.getByLabelText("Run"), "report-2");

    expect(fetchPromptOptimizationReportMock).toHaveBeenCalledWith("report-2");
    await waitFor(() => {
      expect(screen.getByText("GEPA")).toBeInTheDocument();
    });
    expect(
      screen.getByText("No mutation beat the baseline — the original prompt stayed the winner."),
    ).toBeInTheDocument();
  });

  it("shows an error message and keeps the previous report when loading fails", async () => {
    fetchPromptOptimizationReportMock.mockRejectedValue(new Error("Report not found"));

    render(<PromptOptimizationsWorkspace data={workspaceData()} />);

    await userEvent.selectOptions(screen.getByLabelText("Run"), "report-2");

    await waitFor(() => {
      expect(screen.getByText("Report not found")).toBeInTheDocument();
    });
    expect(screen.getByText("MIPROv2")).toBeInTheDocument();
  });
});
